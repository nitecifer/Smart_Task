// SERVICE LAYER — business rules for tasks and the dashboard numbers.
import type { IProjectRepository } from "../interfaces/IProjectRepository.js";
import type { ITaskRepository } from "../interfaces/ITaskRepository.js";
import {
  canAssignTasks,
  canComment,
  canCreateTaskIn,
  canDeleteTask,
  canEditTask,
  canViewProject,
  canViewTask,
  visibilityScope,
  type TaskAccessContext,
} from "../policies/access.policy.js";
import type {
  ProjectRecord,
  TaskFilters,
  TaskQuery,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  UpdateTaskData,
} from "../types/project.types.js";
import type { Actor } from "../types/user.types.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../utils/AppError.js";
import { projectContext } from "./project.service.js";

export interface CreateTaskInput {
  subtasks?: string[];
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: Date | null;
  projectId?: string | null;
  assigneeId?: string | null;
}

const DUE_SOON_DAYS = 7;
const DASHBOARD_LIST_SIZE = 5;
const DASHBOARD_PROJECT_LIMIT = 8;
const DASHBOARD_TODAY_LIMIT = 8;
const DASHBOARD_WORKLOAD_LIMIT = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

// Turns the API's friendly filters into plain conditions:
// assignee "me" → your id, "none" → unassigned; due "overdue" → before today
// and not completed; "today"/"week" → a date range; "none" → no due date.
function toTaskQuery(actor: Actor, f: TaskFilters, now = new Date()): TaskQuery {
  const today = startOfTodayUtc(now);
  const q: TaskQuery = {
    q: f.q,
    status: f.status,
    priority: f.priority,
    dueLte: f.dueBefore,
    dueGte: f.dueAfter,
    createdAfter: f.createdAfter,
    createdBefore: f.createdBefore,
    personalUserId: f.personal ? actor.id : undefined,
    page: f.page,
    pageSize: f.pageSize,
  };
  if (f.projectId) q.projectId = f.projectId === "none" ? null : f.projectId;
  if (f.assignee) q.assigneeId = f.assignee === "me" ? actor.id : f.assignee === "none" ? null : f.assignee;
  switch (f.due) {
    case "overdue":
      q.dueLt = today;
      q.notCompleted = true;
      break;
    case "today":
      q.dueGte = today;
      q.dueLt = new Date(today.getTime() + DAY_MS);
      break;
    case "week":
      q.dueGte = today;
      q.dueLt = new Date(today.getTime() + 7 * DAY_MS);
      break;
    case "none":
      q.noDueDate = true;
      break;
  }
  return q;
}

// Due dates are whole days stored as midnight UTC. A task is overdue once its
// due day is over, so compare against the start of today (UTC).
export function startOfTodayUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function taskContext(t: TaskRecord): TaskAccessContext {
  return {
    userId: t.userId,
    assigneeId: t.assigneeId,
    project: t.project ? { ownerId: t.project.ownerId, memberIds: t.project.memberIds, isPrivate: t.project.isPrivate } : null,
  };
}

export function toTaskDTO(t: TaskRecord, actor: Actor) {
  const ctx = taskContext(t);
  const archived = t.project?.archived ?? false;
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate,
    completedAt: t.completedAt,
    // Same rule as the dashboard's overdue count: due before today and not completed.
    overdue: t.dueDate !== null && t.status !== "COMPLETED" && t.dueDate.getTime() < startOfTodayUtc().getTime(),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    creator: t.creator,
    assignee: t.assignee,
    project: t.project ? { id: t.project.id, name: t.project.name, archived } : null,
    can: {
      edit: !archived && canEditTask(actor, ctx),
      delete: canDeleteTask(actor, ctx),
      assign: !archived && canAssignTasks(actor, ctx.project),
      comment: canComment(actor, ctx),
    },
  };
}

export class TaskService {
  constructor(
    private readonly tasks: ITaskRepository,
    private readonly projects: IProjectRepository,
  ) {}

  async list(actor: Actor, filters: TaskFilters) {
    const { tasks, total } = await this.tasks.list(visibilityScope(actor), toTaskQuery(actor, filters));
    return { tasks: tasks.map((t) => toTaskDTO(t, actor)), total, page: filters.page, pageSize: filters.pageSize };
  }

  async get(actor: Actor, id: string) {
    return toTaskDTO(await this.loadVisible(actor, id), actor);
  }

  async create(actor: Actor, input: CreateTaskInput) {
    let project: ProjectRecord | null = null;
    if (input.projectId) {
      project = await this.projects.findById(actor.orgId, input.projectId);
      if (!project || project.orgId !== actor.orgId || !canViewProject(actor, projectContext(project))) {
        throw new NotFoundError("Project not found");
      }
      if (project.archived) {
        throw new BadRequestError("This project is archived. Restore it before adding tasks.");
      }
    }

    const ctx = project ? projectContext(project) : null;
    if (!canCreateTaskIn(actor, ctx)) {
      throw new ForbiddenError("You can't add tasks to this project");
    }

    if (input.assigneeId) {
      if (!canAssignTasks(actor, ctx)) {
        throw new ForbiddenError("Only the project's Team Lead or an Admin can assign tasks");
      }
      assertAssignable(project!, input.assigneeId);
    }

    const task = await this.tasks.create({
      ...input,
      projectId: project?.id ?? null,
      userId: actor.id,
      orgId: actor.orgId,
      completedAt: input.status === "COMPLETED" ? new Date() : null,
    }, input.assigneeId ? [{ actorId: actor.id, description: "Assigned task" }] : []);
    return toTaskDTO(task, actor);
  }

  async update(actor: Actor, id: string, input: UpdateTaskData, expectedUpdatedAt?: Date) {
    const task = await this.loadVisible(actor, id);
    const ctx = taskContext(task);

    if (task.project?.archived) {
      throw new BadRequestError("This project is archived. Restore it before changing its tasks.");
    }
    if (!canEditTask(actor, ctx)) {
      throw new ForbiddenError("You can't change this task");
    }

    if (input.assigneeId !== undefined && input.assigneeId !== task.assigneeId) {
      if (!canAssignTasks(actor, ctx.project)) {
        throw new ForbiddenError("Only the project's Team Lead or an Admin can assign tasks");
      }
      if (input.assigneeId !== null) {
        const project = await this.projects.findById(actor.orgId, task.projectId!);
        assertAssignable(project!, input.assigneeId);
      }
    }

    // Record when a task is completed, and clear it if it's reopened.
    const statusChanged = input.status !== undefined && input.status !== task.status;
    const completedAt = statusChanged ? (input.status === "COMPLETED" ? new Date() : null) : undefined;
    const data = completedAt === undefined ? input : { ...input, completedAt };

    const activity: { actorId: string; description: string }[] = [];
    if (statusChanged) activity.push({ actorId: actor.id, description: "Changed task status to " + input.status!.replaceAll("_", " ").toLowerCase() });
    if (input.assigneeId !== undefined && input.assigneeId !== task.assigneeId) {
      activity.push({ actorId: actor.id, description: input.assigneeId ? "Assigned task" : "Unassigned task" });
    }
    if (["title", "description", "priority", "dueDate"].some(key => Object.hasOwn(input, key) && input[key as keyof UpdateTaskData] !== undefined)) {
      activity.push({ actorId: actor.id, description: "Updated task details" });
    }
    return toTaskDTO(await this.tasks.update(actor.orgId, id, data, activity, expectedUpdatedAt ?? task.updatedAt), actor);
  }

  async delete(actor: Actor, id: string): Promise<void> {
    const task = await this.loadVisible(actor, id);
    if (!canDeleteTask(actor, taskContext(task))) {
      throw new ForbiddenError("Only the task's creator, the project owner or an Admin can delete it");
    }
    await this.tasks.delete(id, actor);
  }

  async dashboard(actor: Actor) {
    const scope = visibilityScope(actor);
    const now = new Date();

    // Due dates are stored as midnight UTC, so "today" is the current UTC day.
    const dayStart = startOfTodayUtc(now);
    const dayEnd = new Date(dayStart.getTime() + DAY_MS);
    // "Upcoming" starts tomorrow: today's tasks have their own list.
    const until = new Date(dayEnd.getTime() + DUE_SOON_DAYS * DAY_MS);
    const weekAgo = new Date(now.getTime() - 7 * DAY_MS);

    const [counts, dueSoon, recent, progress, projects, assigned, insights, today, workload] = await Promise.all([
      this.tasks.counts(scope, dayStart),
      this.tasks.dueSoon(scope, dayEnd, until, DASHBOARD_LIST_SIZE),
      this.tasks.recentlyUpdated(scope, DASHBOARD_LIST_SIZE),
      this.tasks.progressByProject(scope),
      this.projects.list(scope, { includeArchived: false }),
      this.tasks.openAssignedTo(scope, DASHBOARD_LIST_SIZE),
      this.tasks.insights(scope, weekAgo, dayStart, dayEnd),
      this.tasks.dueBetween(scope, dayStart, dayEnd, DASHBOARD_TODAY_LIMIT),
      this.tasks.workload(scope, DASHBOARD_WORKLOAD_LIMIT),
    ]);

    // Every active project the user can see, busiest first, including empty ones.
    const progressById = new Map(progress.map((p) => [p.projectId, p]));
    const byProject = projects
      .map((p) => {
        const row = progressById.get(p.id) ?? { todo: 0, inProgress: 0, completed: 0 };
        const total = row.todo + row.inProgress + row.completed;
        return { id: p.id, name: p.name, color: p.color, todo: row.todo, inProgress: row.inProgress, completed: row.completed, total };
      })
      .sort((a, b) => b.total - a.total)
      .slice(0, DASHBOARD_PROJECT_LIMIT);

    return {
      counts,
      lastSevenDays: { created: insights.createdSince, completed: insights.completedSince },
      dueToday: insights.dueToday,
      priority: insights.priority,
      today: today.map((t) => toTaskDTO(t, actor)),
      workload,
      byProject,
      assignedToMe: assigned.map((t) => toTaskDTO(t, actor)),
      dueSoon: dueSoon.map((t) => toTaskDTO(t, actor)),
      recentlyUpdated: recent.map((t) => toTaskDTO(t, actor)),
    };
  }

  // 404 both for "doesn't exist" and "not yours to see".
  async loadVisible(actor: Actor, id: string): Promise<TaskRecord> {
    const task = await this.tasks.findById(actor.orgId, id);
    if (!task || task.orgId !== actor.orgId || !canViewTask(actor, taskContext(task))) {
      throw new NotFoundError("Task not found");
    }
    return task;
  }
}

// Tasks can only go to someone in the project who is allowed to work on it.
function assertAssignable(project: ProjectRecord, assigneeId: string): void {
  const people = [project.owner, ...project.members.map((m) => m.user)];
  const person = people.find((u) => u.id === assigneeId);
  if (!person) {
    throw new BadRequestError("Tasks can only be assigned to people in this project");
  }
  if (!person.active) {
    throw new BadRequestError("That person has been deactivated in this organization, so they can't be assigned tasks");
  }
  if (person.role === "VIEWER" || !person.permissions?.includes("tasks:update")) {
    throw new BadRequestError("That person does not have permission to work on assigned tasks");
  }
}
