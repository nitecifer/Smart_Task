import type { Prisma } from "@prisma/client";
import { visibilityScope } from "../policies/access.policy.js";
import { effectivePermissions, hasPermission } from "../policies/permissions.js";
import type { Actor } from "../types/user.types.js";
import { projectVisibilityWhere, taskVisibilityWhere } from "./selects.js";

export const categories = ["PROJECT", "TASK", "MENTION", "DEADLINE", "SYSTEM"] as const;

export async function activeActor(db: Prisma.TransactionClient, orgId: string, userId: string): Promise<Actor | null> {
  const membership = await db.orgMembership.findFirst({
    where: { orgId, userId, deactivatedAt: null, user: { isActive: true } },
    select: { role: true, customRole: { select: { permissions: true } } },
  });
  return membership && { id: userId, orgId, role: membership.role, permissions: effectivePermissions(membership.role, membership.customRole?.permissions) };
}

type Notice = { orgId: string; userId: string; category: typeof categories[number]; message: string; dedupeKey: string; taskId?: string; projectId?: string; emailAttemptedAt?: Date };

export async function canReceive(db: Prisma.TransactionClient, notice: Pick<Notice, "orgId" | "userId" | "taskId" | "projectId"> | { orgId: string; userId: string; taskId: string | null; projectId: string | null }) {
  const actor = await activeActor(db, notice.orgId, notice.userId);
  if (!actor) return false;
  const scope = visibilityScope(actor);
  if (notice.taskId) return hasPermission(actor, "tasks:read") && !!await db.task.findFirst({ where: { id: notice.taskId, ...taskVisibilityWhere(scope) }, select: { id: true } });
  if (notice.projectId) return hasPermission(actor, "projects:read") && !!await db.project.findFirst({ where: { id: notice.projectId, ...projectVisibilityWhere(scope) }, select: { id: true } });
  return true;
}

export async function notify(db: Prisma.TransactionClient, notice: Notice) {
  const preferences = await db.notificationPreference.findUnique({ where: { userId: notice.userId } });
  if (preferences?.muted.includes(notice.category) || !await canReceive(db, notice)) return;
  await db.notification.createMany({ data: [notice], skipDuplicates: true });
}

export async function visibleNotices(db: Prisma.TransactionClient, actor: Actor): Promise<Prisma.NotificationWhereInput> {
  const scope = visibilityScope(actor);
  // Resolve only resources referenced by this user's notifications.
  const [tasks, projects] = await Promise.all([
    hasPermission(actor, "tasks:read") ? db.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT "taskId" AS id FROM "Notification" WHERE "orgId" = ${actor.orgId} AND "userId" = ${actor.id} AND "taskId" IS NOT NULL` : [],
    hasPermission(actor, "projects:read") ? db.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT "projectId" AS id FROM "Notification" WHERE "orgId" = ${actor.orgId} AND "userId" = ${actor.id} AND "taskId" IS NULL AND "projectId" IS NOT NULL` : [],
  ]);
  const [visibleTasks, visibleProjects] = await Promise.all([
    tasks.length ? db.task.findMany({ where: { ...taskVisibilityWhere(scope), id: { in: tasks.map(t => t.id) } }, select: { id: true } }) : [],
    projects.length ? db.project.findMany({ where: { ...projectVisibilityWhere(scope), id: { in: projects.map(p => p.id) } }, select: { id: true } }) : [],
  ]);
  return { orgId: actor.orgId, userId: actor.id, OR: [
    { taskId: { in: visibleTasks.map(t => t.id) } },
    { taskId: null, projectId: { in: visibleProjects.map(p => p.id) } },
    { taskId: null, projectId: null },
  ] };
}
