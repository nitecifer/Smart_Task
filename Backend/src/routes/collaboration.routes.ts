import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { getActor } from "../middleware/requireAuth.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { actorRateLimit } from "../middleware/actorRateLimit.js";
import { canEditTask, canViewProject, canEditProject, visibilityScope } from "../policies/access.policy.js";
import { effectivePermissions, hasPermission } from "../policies/permissions.js";
import { workflowSchema } from "../policies/workflow.policy.js";
import { categories, visibleNotices } from "../repositories/notification.repository.js";
import { lockOrg } from "../repositories/org-write-lock.js";
import { projectVisibilityWhere, taskVisibilityWhere } from "../repositories/selects.js";
import { taskContext, type TaskService } from "../services/task.service.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../utils/AppError.js";

const identifier = z.string().min(1).max(100);
const relationInput = z.object({ kind: z.enum(["parent", "blocker"]), targetId: identifier.nullable(), remove: z.boolean().optional() });

export function createCollaborationRouter(tasks: TaskService, guards: RequestHandler[]) {
  const router = Router();
  router.use(...guards);

  router.get("/tasks/:id", requirePermission("tasks:read"), async (req, res) => {
    const actor = getActor(req);
    const task = await tasks.loadVisible(actor, identifier.parse(req.params.id));
    const filter = taskVisibilityWhere(visibilityScope(actor));
    const q = z.string().trim().max(100).optional().parse(req.query.q);
    const projection = { id: true, title: true, status: true } as const;
    const row = await prisma.task.findUniqueOrThrow({ where: { id: task.id }, select: {
      parent: { where: filter, select: projection },
      subtasks: { where: filter, select: projection, take: 100 },
      blockers: { where: { blocker: filter }, select: { blocker: { select: projection } }, take: 100 },
      blocking: { where: { task: filter }, select: { task: { select: projection } }, take: 100 },
      activities: { where: q ? { OR: [{ description: { contains: q, mode: "insensitive" } }, { actor: { name: { contains: q, mode: "insensitive" } } }] } : {}, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50, select: { id: true, description: true, createdAt: true, actor: { select: { name: true } } } },
      project: { select: { workflow: true } },
    } });
    const candidates = !task.project?.archived && canEditTask(actor, taskContext(task)) ? await prisma.task.findMany({
      where: { AND: [filter, { id: { not: task.id }, projectId: task.projectId }, task.projectId ? {} : { userId: task.userId }] },
      select: projection, orderBy: { title: "asc" }, take: 100,
    }) : [];
    res.json({ success: true, data: { ...row, candidates } });
  });

  router.patch("/tasks/:id/relations", requirePermission("tasks:read", "tasks:update"), async (req, res) => {
    const actor = getActor(req);
    const input = relationInput.parse(req.body);
    const task = await tasks.loadVisible(actor, identifier.parse(req.params.id));
    if (!canEditTask(actor, taskContext(task)) || task.project?.archived) throw new ForbiddenError();
    const filter = taskVisibilityWhere(visibilityScope(actor));
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId);
      const current = await tx.task.findFirst({ where: { ...filter, id: task.id }, select: { id: true, status: true, projectId: true, userId: true, project: { select: { archived: true } } } });
      if (!current || current.project?.archived) throw new ForbiddenError();
      const target = input.targetId && await tx.task.findFirst({ where: { ...filter, id: input.targetId, projectId: current.projectId, ...(current.projectId ? {} : { userId: current.userId }) }, select: { id: true, status: true } });
      if (input.targetId && !target) throw new NotFoundError("Related task not found");
      if (target && target.id === current.id) throw new ConflictError("A task cannot depend on itself");
      if (input.kind === "parent") {
        if (target && (await tx.$queryRaw<{ id: string }[]>`WITH RECURSIVE ancestors(id) AS (SELECT ${target.id}::text UNION SELECT t."parentId" FROM "Task" t JOIN ancestors a ON t.id = a.id WHERE t."parentId" IS NOT NULL) SELECT id FROM ancestors WHERE id = ${current.id}`).length) throw new ConflictError("This parent would create a cycle");
        await tx.task.update({ where: { id: current.id }, data: { parentId: target ? target.id : null } });
      } else {
        if (!target) throw new BadRequestError("Choose a blocking task");
        if (input.remove) await tx.taskDependency.deleteMany({ where: { taskId: current.id, blockerId: target.id } });
        else {
          if (current.status === "COMPLETED" && target.status !== "COMPLETED") throw new ConflictError("Reopen this task before adding an incomplete blocker");
          if ((await tx.$queryRaw<{ id: string }[]>`WITH RECURSIVE blockers(id) AS (SELECT ${target.id}::text UNION SELECT d."blockerId" FROM "TaskDependency" d JOIN blockers b ON d."taskId" = b.id) SELECT id FROM blockers WHERE id = ${current.id}`).length) throw new ConflictError("This dependency would create a cycle");
          await tx.taskDependency.createMany({ data: [{ taskId: current.id, blockerId: target.id }], skipDuplicates: true });
        }
      }
      await tx.taskActivity.create({ data: { taskId: current.id, actorId: actor.id, description: input.kind === "parent" ? "Changed parent task" : input.remove ? "Removed blocking dependency" : "Added blocking dependency" } });
    });
    res.json({ success: true, data: {} });
  });

  router.patch("/projects/:id/workflow", requirePermission("projects:read", "projects:update"), async (req, res) => {
    const actor = getActor(req);
    const workflow = workflowSchema.parse(req.body);
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId);
      const project = await tx.project.findFirst({ where: { id: identifier.parse(req.params.id), orgId: actor.orgId }, include: { members: { select: { userId: true } } } });
      if (!project) throw new NotFoundError();
      const context = { ...project, memberIds: project.members.map(m => m.userId) };
      if (!canViewProject(actor, context)) throw new NotFoundError();
      if (!canEditProject(actor, context) || project.archived) throw new ForbiddenError();
      await tx.project.update({ where: { id: project.id }, data: { workflow } });
      await tx.auditLog.create({ data: { orgId: actor.orgId, actorId: actor.id, event: "WORKFLOW_UPDATED", target: project.id } });
    });
    res.json({ success: true, data: {} });
  });

  router.get("/notifications", async (req, res) => {
    const actor = getActor(req);
    const category = z.enum(categories).optional().parse(req.query.category);
    const page = z.coerce.number().int().min(1).max(1000).default(1).parse(req.query.page);
    const visible = await visibleNotices(prisma, actor);
    const [items, unread, preferences] = await Promise.all([
      prisma.notification.findMany({ where: { ...visible, category }, select: { id: true, category: true, message: true, taskId: true, projectId: true, createdAt: true, readAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * 25, take: 25 }),
      prisma.notification.count({ where: { ...visible, readAt: null } }),
      prisma.notificationPreference.findUnique({ where: { userId: actor.id } }),
    ]);
    res.json({ success: true, data: { items, unread, preferences: preferences ?? { muted: [], email: false } } });
  });

  router.patch("/notifications/read", async (req, res) => {
    const actor = getActor(req);
    const { id } = z.object({ id: identifier.optional() }).strict().parse(req.body);
    const visible = await visibleNotices(prisma, actor);
    await prisma.notification.updateMany({ where: { ...visible, id, readAt: null }, data: { readAt: new Date() } });
    res.json({ success: true, data: {} });
  });

  router.put("/notifications/preferences", async (req, res) => {
    const { id } = getActor(req);
    const preferences = z.object({ muted: z.array(z.enum(categories)).max(categories.length), email: z.boolean() }).parse(req.body);
    await prisma.notificationPreference.upsert({ where: { userId: id }, create: { ...preferences, userId: id }, update: preferences });
    res.json({ success: true, data: {} });
  });

  router.post("/presence", actorRateLimit(75), async (req, res) => {
    const actor = getActor(req);
    const { taskId } = z.object({ taskId: identifier.optional() }).strict().parse(req.body);
    if (taskId) {
      await tasks.loadVisible(actor, taskId);
      if (!hasPermission(actor, "comments:write")) throw new ForbiddenError();
    }
    const now = new Date();
    const seen = { orgId: actor.orgId, userId: actor.id, lastSeenAt: now };
    const typing = taskId ? { typingTaskId: taskId, typingUntil: new Date(now.getTime() + 6000) } : {};
    await prisma.collaborationPresence.upsert({ where: { orgId_userId: { orgId: actor.orgId, userId: actor.id } }, create: { ...seen, ...typing }, update: { lastSeenAt: now, ...typing } });
    res.json({ success: true, data: {} });
  });

  router.get("/live", actorRateLimit(150), async (req, res) => {
    const actor = getActor(req);
    const taskId = identifier.optional().parse(req.query.taskId);
    const task = taskId ? await tasks.loadVisible(actor, taskId) : null;
    const scope = visibilityScope(actor);
    const taskFilter = taskVisibilityWhere(scope);
    const projectFilter = projectVisibilityWhere(scope);
    const canReadTasks = hasPermission(actor, "tasks:read");
    const noticeFilter = await visibleNotices(prisma, actor);
    const [tasksStamp, projectsStamp, commentsStamp, activityStamp, unread, latestNotice, presence] = await Promise.all([
      canReadTasks ? prisma.task.aggregate({ where: taskFilter, _count: true, _max: { updatedAt: true } }) : null,
      hasPermission(actor, "projects:read") ? prisma.project.aggregate({ where: projectFilter, _count: true, _max: { updatedAt: true } }) : null,
      task ? prisma.comment.aggregate({ where: { taskId: task.id }, _count: true, _max: { updatedAt: true } }) : null,
      task ? prisma.taskActivity.aggregate({ where: { taskId: task.id }, _count: true, _max: { createdAt: true } }) : null,
      prisma.notification.count({ where: { ...noticeFilter, readAt: null } }),
      prisma.notification.findFirst({ where: noticeFilter, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true } }),
      task?.project ? prisma.orgMembership.findMany({ where: { orgId: actor.orgId, deactivatedAt: null, user: { isActive: true }, userId: { in: [...task.project.memberIds, task.project.ownerId] } }, select: { userId: true, role: true, customRole: { select: { permissions: true } }, user: { select: { name: true } } }, take: 100 }) : [],
    ]);
    const allowed = presence.filter(member => effectivePermissions(member.role, member.customRole?.permissions).includes("tasks:read"));
    const now = new Date();
    const online = allowed.length ? await prisma.collaborationPresence.findMany({ where: { orgId: actor.orgId, userId: { in: allowed.map(member => member.userId) }, lastSeenAt: { gte: new Date(now.getTime() - 45000) } } }) : [];
    const byUser = new Map(online.map(row => [row.userId, row]));
    const people = allowed.map(member => ({ id: member.userId, name: member.user.name, online: byUser.has(member.userId), typing: byUser.get(member.userId)?.typingTaskId === task?.id && (byUser.get(member.userId)?.typingUntil?.getTime() ?? 0) > now.getTime() }));
    res.set("Cache-Control", "no-store").json({ success: true, data: { version: JSON.stringify([tasksStamp, projectsStamp, commentsStamp, activityStamp, latestNotice, unread]), unread, people } });
  });
  return router;
}
