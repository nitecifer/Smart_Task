// REPOSITORY LAYER — reads and writes tasks.
import type { Prisma, PrismaClient } from "@prisma/client";
import type { ITaskRepository, ProjectProgressRow, TaskCounts, TaskInsights, WorkloadRow } from "../interfaces/ITaskRepository.js";
import type {
  CreateTaskData,
  TaskQuery,
  TaskRecord,
  UpdateTaskData,
  VisibilityScope,
} from "../types/project.types.js";
import { taskVisibilityWhere, userSummarySelect } from "./selects.js";
import type { Actor } from "../types/user.types.js";
import { auditData } from "./audit.repository.js";
import { lockOrg } from "./org-write-lock.js";
import { validateTransition } from "../policies/workflow.policy.js";
import { ConflictError, NotFoundError } from "../utils/AppError.js";
import { notify } from "./notification.repository.js";
import { enqueueTask } from "../integrations/sync.js";

async function captureEvent(tx: Prisma.TransactionClient, task: TaskRow, trigger: string) {
  if (!task.projectId) return;
  await enqueueTask(tx, task, trigger);
  if (!await tx.automationRule.findFirst({ where: { orgId: task.orgId, projectId: task.projectId, enabled: true, deletedAt: null, config: { path: ["trigger"], equals: trigger } }, select: { id: true } })) return;
  await tx.automationEvent.create({ data: {
    orgId: task.orgId, projectId: task.projectId, taskId: task.id, trigger,
    snapshot: { status: task.status, priority: task.priority },
  } });
}

const taskInclude = {
  creator: { select: userSummarySelect },
  assignee: { select: userSummarySelect },
  project: {
    select: { id: true, name: true, ownerId: true, archived: true, isPrivate: true, members: { select: { userId: true } } },
  },
} satisfies Prisma.TaskInclude;

type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

// Flattens the project's member rows into a plain list of ids for the access policy.
function toRecord(row: TaskRow): TaskRecord {
  const { project, ...task } = row;
  return {
    ...task,
    project: project
      ? {
          id: project.id,
          name: project.name,
          ownerId: project.ownerId,
          archived: project.archived,
          isPrivate: project.isPrivate,
          memberIds: project.members.map((m) => m.userId),
        }
      : null,
  };
}

function filterWhere(f: TaskQuery): Prisma.TaskWhereInput {
  const and: Prisma.TaskWhereInput[] = [];
  if (f.q) and.push({ title: { contains: f.q, mode: "insensitive" } });
  if (f.status?.length) and.push({ status: { in: f.status } });
  if (f.notCompleted) and.push({ status: { not: "COMPLETED" } });
  if (f.priority?.length) and.push({ priority: { in: f.priority } });
  if (f.projectId !== undefined) and.push({ projectId: f.projectId });
  if (f.assigneeId !== undefined) and.push({ assigneeId: f.assigneeId });
  if (f.noDueDate) and.push({ dueDate: null });
  if (f.dueGte || f.dueLte || f.dueLt) and.push({ dueDate: { gte: f.dueGte, lte: f.dueLte, lt: f.dueLt } });
  if (f.createdAfter || f.createdBefore) and.push({ createdAt: { gte: f.createdAfter, lt: f.createdBefore } });
  if (f.personalUserId) and.push({ OR: [{ userId: f.personalUserId }, { assigneeId: f.personalUserId }] });
  return { AND: and };
}

export class PrismaTaskRepository implements ITaskRepository {
  constructor(private readonly db: PrismaClient) {}

  async findById(orgId: string, id: string): Promise<TaskRecord | null> {
    const row = await this.db.task.findUnique({ where: { id, orgId }, include: taskInclude });
    return row ? toRecord(row) : null;
  }

  async list(scope: VisibilityScope, filters: TaskQuery): Promise<{ tasks: TaskRecord[]; total: number }> {
    const where: Prisma.TaskWhereInput = { AND: [taskVisibilityWhere(scope), filterWhere(filters)] };
    const [rows, total] = await this.db.$transaction([
      this.db.task.findMany({
        where,
        include: taskInclude,
        orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      }),
      this.db.task.count({ where }),
    ]);
    return { tasks: rows.map(toRecord), total };
  }

  async create({ subtasks = [], ...data }: CreateTaskData, activity: { actorId: string; description: string }[] = []): Promise<TaskRecord> {
    return this.db.$transaction(async tx => {
      const task = await tx.task.create({ data: { ...data, activities: { create: [{ actorId: data.userId, description: "Created task" }, ...activity] } }, include: taskInclude });
      await captureEvent(tx, task, "TASK_CREATED");
      for (const title of subtasks) {
        const child = await tx.task.create({ data: { title, parentId: task.id, orgId: task.orgId, projectId: task.projectId, userId: data.userId, activities: { create: { actorId: data.userId, description: "Created subtask" } } }, include: taskInclude });
        await captureEvent(tx, child, "TASK_CREATED");
      }
      if (task.assigneeId && task.assigneeId !== data.userId) await notify(tx, { orgId: task.orgId, userId: task.assigneeId, taskId: task.id, category: "TASK", message: "A task was assigned to you", dedupeKey: `assignment:${task.id}:${task.updatedAt.getTime()}` });
      return toRecord(task);
    });
  }

  async update(orgId: string, id: string, data: UpdateTaskData, activity: { actorId: string; description: string }[] = [], expectedUpdatedAt?: Date): Promise<TaskRecord> {
    return this.db.$transaction(async tx => {
      await lockOrg(tx, orgId);
      const where = { id, orgId };
      const current = await tx.task.findUnique({ where, select: { status: true, projectId: true, updatedAt: true, assigneeId: true, project: { select: { archived: true } } } });
      if (!current) throw new NotFoundError("Task not found");
      if (expectedUpdatedAt && current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) throw new ConflictError("This task changed. Refresh before saving again.");
      if (current.project?.archived) throw new ConflictError("This project has been archived");
      await validateTransition(tx, id, current.projectId, current.status, data.status);
      const task = await tx.task.update({ where, data: { ...data, activities: { create: activity } }, include: taskInclude });
      await captureEvent(tx, task, "TASK_UPDATED");
      if (task.assigneeId && task.assigneeId !== current.assigneeId && task.assigneeId !== activity[0]?.actorId) await notify(tx, { orgId: task.orgId, userId: task.assigneeId, taskId: task.id, category: "TASK", message: "A task was assigned to you", dedupeKey: `assignment:${task.id}:${task.updatedAt.getTime()}` });
      return toRecord(task);
    });
  }

  async delete(id: string, actor: Actor): Promise<void> {
    await this.db.$transaction(async tx => {
      const task = await tx.task.delete({ where: { id, orgId: actor.orgId } });
      await enqueueTask(tx, task, "TASK_DELETED");
      await tx.auditLog.create({ data: auditData(actor, "TASK_DELETED", id) });
    });
  }

  async unassignInProject(orgId: string, projectId: string, userId: string): Promise<void> {
    await this.db.task.updateMany({ where: { orgId, projectId, assigneeId: userId }, data: { assigneeId: null } });
  }

  // overdueBefore: start of today; tasks due before it and not completed are overdue.
  async counts(scope: VisibilityScope, overdueBefore: Date): Promise<TaskCounts> {
    const visible = taskVisibilityWhere(scope);
    const count = (extra: Prisma.TaskWhereInput) => this.db.task.count({ where: { AND: [visible, extra] } });
    const [all, todo, inProgress, completed, overdue] = await Promise.all([
      count({}),
      count({ status: "TODO" }),
      count({ status: "IN_PROGRESS" }),
      count({ status: "COMPLETED" }),
      count({ status: { not: "COMPLETED" }, dueDate: { lt: overdueBefore } }),
    ]);
    return { all, todo, inProgress, completed, overdue };
  }

  async dueSoon(scope: VisibilityScope, now: Date, until: Date, limit: number): Promise<TaskRecord[]> {
    const rows = await this.db.task.findMany({
      where: { AND: [taskVisibilityWhere(scope), { status: { not: "COMPLETED" }, dueDate: { gte: now, lte: until } }] },
      include: taskInclude,
      orderBy: { dueDate: "asc" },
      take: limit,
    });
    return rows.map(toRecord);
  }

  async progressByProject(scope: VisibilityScope): Promise<ProjectProgressRow[]> {
    const groups = await this.db.task.groupBy({
      by: ["projectId", "status"],
      where: { AND: [taskVisibilityWhere(scope), { projectId: { not: null } }, { project: { archived: false } }] },
      _count: { _all: true },
    });
    const byProject = new Map<string, ProjectProgressRow>();
    for (const g of groups) {
      const id = g.projectId!;
      const row = byProject.get(id) ?? { projectId: id, todo: 0, inProgress: 0, completed: 0 };
      if (g.status === "TODO") row.todo += g._count._all;
      else if (g.status === "IN_PROGRESS") row.inProgress += g._count._all;
      else row.completed += g._count._all;
      byProject.set(id, row);
    }
    return [...byProject.values()];
  }

  async openAssignedTo(scope: VisibilityScope, limit: number): Promise<TaskRecord[]> {
    const rows = await this.db.task.findMany({
      where: { AND: [taskVisibilityWhere(scope), { assigneeId: scope.userId, status: { not: "COMPLETED" } }] },
      include: taskInclude,
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async insights(scope: VisibilityScope, since: Date, dayStart: Date, dayEnd: Date): Promise<TaskInsights> {
    const visible = taskVisibilityWhere(scope);
    const count = (extra: Prisma.TaskWhereInput) => this.db.task.count({ where: { AND: [visible, extra] } });
    const [createdSince, completedSince, dueToday, high, medium, low] = await Promise.all([
      count({ createdAt: { gte: since } }),
      count({ status: "COMPLETED", completedAt: { gte: since } }),
      count({ status: { not: "COMPLETED" }, dueDate: { gte: dayStart, lt: dayEnd } }),
      count({ priority: "HIGH" }),
      count({ priority: "MEDIUM" }),
      count({ priority: "LOW" }),
    ]);
    return { createdSince, completedSince, dueToday, priority: { high, medium, low } };
  }

  async dueBetween(scope: VisibilityScope, start: Date, end: Date, limit: number): Promise<TaskRecord[]> {
    const rows = await this.db.task.findMany({
      where: { AND: [taskVisibilityWhere(scope), { dueDate: { gte: start, lt: end } }] },
      include: taskInclude,
      orderBy: [{ status: "asc" }, { priority: "desc" }, { createdAt: "asc" }],
      take: limit,
    });
    return rows.map(toRecord);
  }

  async workload(scope: VisibilityScope, limit: number): Promise<WorkloadRow[]> {
    const groups = await this.db.task.groupBy({
      by: ["assigneeId", "status"],
      where: { AND: [taskVisibilityWhere(scope), { assigneeId: { not: null } }] },
      _count: { _all: true },
    });
    const byUser = new Map<string, { open: number; completed: number }>();
    for (const g of groups) {
      const row = byUser.get(g.assigneeId!) ?? { open: 0, completed: 0 };
      if (g.status === "COMPLETED") row.completed += g._count._all;
      else row.open += g._count._all;
      byUser.set(g.assigneeId!, row);
    }
    const users = await this.db.user.findMany({ where: { id: { in: [...byUser.keys()] } }, select: userSummarySelect });
    return users
      .map((user) => ({ user, ...byUser.get(user.id)! }))
      .sort((a, b) => b.open - a.open || b.completed - a.completed)
      .slice(0, limit);
  }

  async recentlyUpdated(scope: VisibilityScope, limit: number): Promise<TaskRecord[]> {
    const rows = await this.db.task.findMany({
      where: taskVisibilityWhere(scope),
      include: taskInclude,
      orderBy: { updatedAt: "desc" },
      take: limit,
    });
    return rows.map(toRecord);
  }
}
