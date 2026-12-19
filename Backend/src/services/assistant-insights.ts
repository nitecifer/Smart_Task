import type { Prisma, TaskPriority } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { canAssignTasks, visibilityScope } from "../policies/access.policy.js";
import { effectivePermissions } from "../policies/permissions.js";
import { projectVisibilityWhere, taskVisibilityWhere } from "../repositories/selects.js";
import type { Actor } from "../types/user.types.js";
import { NotFoundError } from "../utils/AppError.js";
import { startOfTodayUtc } from "./task.service.js";

const day = 86400000;

export function assessTask(task: { dueDate: Date | null; blocked: boolean; status: string; priority: TaskPriority }, today: Date) {
  const days = task.dueDate ? Math.floor((task.dueDate.getTime() - today.getTime()) / day) : null;
  const risk = days === null ? "UNKNOWN" : days < 0 || (days <= 2 && task.blocked) || (days <= 1 && task.status === "TODO") ? "HIGH"
    : days <= 2 || task.blocked ? "MEDIUM" : "LOW";
  const priority = risk === "HIGH" || task.priority === "HIGH" ? "HIGH" : risk === "MEDIUM" ? "MEDIUM" : task.priority;
  const reasons = [days === null ? "No due date" : days < 0 ? "Past due" : days === 0 ? "Due today" : `Due in ${days} ${days === 1 ? "day" : "days"}`];
  if (task.blocked) reasons.push("Has an unfinished blocker");
  if (task.status === "TODO") reasons.push("Work has not started");
  if (task.priority === "HIGH") reasons.push("Already marked high priority");
  return { risk, priority, reasons, score: Number(risk === "HIGH") * 8 + Number(priority === "HIGH") * 4 + Number(risk === "MEDIUM") * 2 + Number(task.blocked) };
}

export async function projectInsights(actor: Actor, projectId: string, now = new Date()) {
  const scope = visibilityScope(actor);
  const project = await prisma.project.findFirst({ where: { id: projectId, ...projectVisibilityWhere(scope) }, select: {
    id: true, name: true, deadline: true, ownerId: true, archived: true, isPrivate: true, members: { select: { userId: true } },
  } });
  if (!project) throw new NotFoundError("Project not found");
  const today = startOfTodayUtc(now);
  const where: Prisma.TaskWhereInput = { AND: [taskVisibilityWhere(scope), { projectId }, actor.role === "MEMBER" ? { OR: [{ userId: actor.id }, { assigneeId: actor.id }] } : {}] };
  const open: Prisma.TaskWhereInput = { ...where, status: { not: "COMPLETED" } };
  const blocked = { blockers: { some: { blocker: { status: { not: "COMPLETED" as const } } } } };
  const memberIds = [...new Set([project.ownerId, ...project.members.map(member => member.userId)])];
  const canSuggest = !project.archived && canAssignTasks(actor, { ...project, memberIds });
  const [statuses, overdue, blockedCount, urgent, recent, members, workload, shipped] = await Promise.all([
    prisma.task.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.task.count({ where: { ...open, dueDate: { lt: today } } }),
    prisma.task.count({ where: { ...open, ...blocked } }),
    prisma.task.findMany({ where: { AND: [open, { OR: [{ dueDate: { lte: new Date(today.getTime() + 14 * day) } }, { priority: "HIGH" }, blocked] }] }, select: {
      id: true, title: true, priority: true, dueDate: true, status: true,
      _count: { select: { blockers: { where: { blocker: { status: { not: "COMPLETED" } } } } } },
    }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { id: "asc" }], take: 50 }),
    prisma.task.findMany({ where: { ...where, status: "COMPLETED" }, select: { id: true, title: true, completedAt: true }, orderBy: [{ completedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }], take: 3 }),
    canSuggest ? prisma.orgMembership.findMany({ where: { orgId: actor.orgId, userId: { in: memberIds }, deactivatedAt: null, user: { isActive: true } }, select: { userId: true, role: true, user: { select: { name: true } }, customRole: { select: { permissions: true } } } }) : [],
    canSuggest ? prisma.task.groupBy({ by: ["assigneeId"], where: open, _count: { _all: true } }) : [],
    canSuggest ? prisma.task.groupBy({ by: ["assigneeId"], where: { ...where, status: "COMPLETED", completedAt: { gte: new Date(today.getTime() - 30 * day) } }, _count: { _all: true } }) : [],
  ]);
  const toDo = statuses.find(item => item.status === "TODO")?._count._all ?? 0;
  const inProgress = statuses.find(item => item.status === "IN_PROGRESS")?._count._all ?? 0;
  const completed = statuses.find(item => item.status === "COMPLETED")?._count._all ?? 0;
  const remaining = toDo + inProgress;
  const days = project.deadline ? Math.floor((project.deadline.getTime() - today.getTime()) / day) : null;
  const risk = remaining === 0 ? "LOW" : days === null ? "UNKNOWN" : days < 0 || (days <= 3 && (blockedCount || overdue || toDo)) ? "HIGH" : days <= 7 || overdue || blockedCount ? "MEDIUM" : "LOW";
  const currentLoad = new Map(workload.map(row => [row.assigneeId, row._count._all]));
  const recentDelivery = new Map(shipped.map(row => [row.assigneeId, row._count._all]));
  const candidates = members.filter(member => {
    const permissions = effectivePermissions(member.role, member.customRole?.permissions);
    return member.role !== "VIEWER" && permissions.includes("tasks:read") && permissions.includes("tasks:update");
  }).map(member => ({ id: member.userId, name: member.user.name, open: currentLoad.get(member.userId) ?? 0, completedRecently: recentDelivery.get(member.userId) ?? 0 }))
    .sort((a, b) => a.open - b.open || b.completedRecently - a.completedRecently || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).slice(0, 3);
  const ranked = urgent.map(({ _count, ...task }) => ({ ...task, ...assessTask({ ...task, blocked: _count.blockers > 0 }, today) })).sort((a, b) => b.score - a.score).slice(0, 10)
    .map(({ score: _score, ...task }) => task);
  return { project: { id: project.id, name: project.name, deadline: project.deadline }, summary: { toDo, inProgress, completed, overdue, blocked: blockedCount }, risk, recent, ranked, candidates, canSuggest };
}
