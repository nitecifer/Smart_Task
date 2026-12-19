import type { Prisma, PrismaClient } from "@prisma/client";
import type { Actor } from "../types/user.types.js";
import type { z } from "zod";
import type { dashboardQuery } from "../validators/app.validators.js";
import { visibilityScope } from "../policies/access.policy.js";
import { projectVisibilityWhere, taskVisibilityWhere, userSummarySelect } from "./selects.js";
import { startOfTodayUtc } from "../services/task.service.js";

export type DashboardFilter = z.infer<typeof dashboardQuery>;
const DAY = 86400000;
const dateKey = (date: Date) => date.toISOString().slice(0, 10);

export function dashboardRange(filter: DashboardFilter, today: Date) {
  const end = new Date(today.getTime() + DAY);
  if (filter.period === "custom" && filter.from && filter.to) {
    return { from: new Date(filter.from), to: new Date(Date.parse(filter.to) + DAY) };
  }
  if (filter.period === "today") return { from: today, to: end };
  if (filter.period === "7d") return { from: new Date(end.getTime() - 7 * DAY), to: end };
  if (filter.period === "30d") return { from: new Date(end.getTime() - 30 * DAY), to: end };
  if (filter.period === "month") return { from: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)), to: end };
  return null;
}

const taskSelect = {
  id: true, title: true, status: true, priority: true, dueDate: true, createdAt: true,
  updatedAt: true, completedAt: true, assignee: { select: userSummarySelect },
  creator: { select: userSummarySelect }, project: { select: { id: true, name: true } },
} satisfies Prisma.TaskSelect;

export class DashboardRepository {
  constructor(private readonly db: PrismaClient) {}

  async read(actor: Actor, filter: DashboardFilter, now = new Date()) {
    const today = startOfTodayUtc(now);
    const tomorrow = new Date(today.getTime() + DAY);
    const scope = visibilityScope(actor);
    const range = dashboardRange(filter, today);
    const team = actor.role === "ADMIN" || actor.role === "TEAM_LEAD";
    const projectScope = projectVisibilityWhere(scope);
    const base: Prisma.TaskWhereInput = {
      AND: [
        taskVisibilityWhere(scope),
        filter.projectId ? { projectId: filter.projectId } : {},
        filter.status ? { status: filter.status } : {},
        actor.role === "MEMBER" ? { OR: [{ assigneeId: actor.id }, { userId: actor.id }] } : {},
        team && filter.assignee ? { assigneeId: filter.assignee === "me" ? actor.id : filter.assignee } : {},
      ],
    };
    const where: Prisma.TaskWhereInput = { AND: [base, range ? { createdAt: { gte: range.from, lt: range.to } } : {}] };
    const open: Prisma.TaskWhereInput = { status: { not: "COMPLETED" } };
    const matchingProjects: Prisma.ProjectWhereInput = {
      AND: [projectScope, filter.projectId ? { id: filter.projectId } : {},
        filter.assignee && team ? { tasks: { some: where } } : {}],
    };
    const list = (extra: Prisma.TaskWhereInput, orderBy: Prisma.TaskOrderByWithRelationInput, take = 8) =>
      this.db.task.findMany({ where: { AND: [where, extra] }, select: taskSelect, orderBy, take });
    const chartEnd = range?.to ?? tomorrow;
    const chartStart = range?.from ?? new Date(chartEnd.getTime() - 30 * DAY);
    const [statuses, priorities, projectGroups, workloadGroups, projectOptions, projects, overdue, todayTasks, upcoming,
<<<<<<< HEAD
      overdueTasks, urgent, recent, comments, createdDates, completedDates, previousCreated, previousCompleted, personal, members, calendar, activity] =
=======
      overdueTasks, urgent, recent, comments, createdDates, completedDates, previousCreated, previousCompleted, personal, members, calendar] =
>>>>>>> 91e1e8a0cebd15da6e5153c551d9ab33e4fbd04a
      await Promise.all([
        this.db.task.groupBy({ by: ["status"], where, _count: { _all: true } }),
        this.db.task.groupBy({ by: ["priority"], where, _count: { _all: true } }),
        this.db.task.groupBy({ by: ["projectId", "status"], where, _count: { _all: true } }),
        team ? this.db.task.groupBy({ by: ["assigneeId", "status"], where: { AND: [where, { assigneeId: { not: null } }] }, _count: { _all: true } }) : [],
        this.db.project.findMany({ where: projectScope, select: { id: true, name: true }, orderBy: { name: "asc" } }),
        this.db.project.findMany({ where: matchingProjects, select: { id: true, name: true, archived: true, startDate: true, deadline: true, createdAt: true, updatedAt: true, owner: { select: userSummarySelect }, members: { select: { user: { select: userSummarySelect } } } }, orderBy: { updatedAt: "desc" } }),
        this.db.task.count({ where: { AND: [where, open, { dueDate: { lt: today } }] } }),
        list({ AND: [open, { dueDate: { gte: today, lt: tomorrow } }] }, { dueDate: "asc" }),
        list({ AND: [open, { dueDate: { gte: tomorrow, lt: new Date(tomorrow.getTime() + 7 * DAY) } }] }, { dueDate: "asc" }),
        list({ AND: [open, { dueDate: { lt: today } }] }, { dueDate: "asc" }),
        list({ AND: [open, { priority: "HIGH" }] }, { dueDate: "asc" }),
        list({}, { updatedAt: "desc" }, 15),
        this.db.comment.findMany({ where: { task: where }, select: { id: true, createdAt: true, author: { select: userSummarySelect }, task: { select: { id: true, title: true } } }, orderBy: { createdAt: "desc" }, take: 15 }),
        this.db.task.groupBy({ by: ["createdAt", "status"], where: { AND: [where, { createdAt: { gte: chartStart, lt: chartEnd } }] }, _count: { _all: true } }),
        this.db.task.groupBy({ by: ["completedAt"], where: { AND: [where, { completedAt: { gte: chartStart, lt: chartEnd } }] }, _count: { _all: true } }),
        this.db.task.count({ where: { AND: [base, { createdAt: { gte: new Date(chartStart.getTime() - (chartEnd.getTime() - chartStart.getTime())), lt: chartStart } }] } }),
        this.db.task.count({ where: { AND: [base, { completedAt: { gte: new Date(chartStart.getTime() - (chartEnd.getTime() - chartStart.getTime())), lt: chartStart } }] } }),
        this.db.task.groupBy({ by: ["status"], where: { AND: [where, { assigneeId: actor.id }] }, _count: { _all: true } }),
        team ? this.db.orgMembership.findMany({ where: { orgId: actor.orgId, ...(actor.role === "TEAM_LEAD" ? { user: { OR: [{ ownedProjects: { some: projectScope } }, { memberships: { some: { project: projectScope } } }] } } : {}) }, select: { role: true, deactivatedAt: true, user: { select: userSummarySelect } } }) : [],
        list({ AND: [open, { dueDate: { gte: today, lt: new Date(today.getTime() + 30 * DAY) } }] }, { dueDate: "asc" }, 100),
<<<<<<< HEAD
        this.db.taskActivity.findMany({ where: { task: where, ...(range ? { createdAt: { gte: range.from, lt: range.to } } : {}) }, select: { id: true, createdAt: true, description: true, actor: { select: userSummarySelect }, task: { select: { id: true, title: true } } }, orderBy: { createdAt: "desc" }, take: 20 }),
=======
>>>>>>> 91e1e8a0cebd15da6e5153c551d9ab33e4fbd04a
      ]);
    const statusCount = (rows: typeof statuses, status: string) => rows.find((r) => r.status === status)?._count._all ?? 0;
    const counts = { all: statuses.reduce((n, r) => n + r._count._all, 0), todo: statusCount(statuses, "TODO"), inProgress: statusCount(statuses, "IN_PROGRESS"), completed: statusCount(statuses, "COMPLETED"), overdue };
    const priority = Object.fromEntries(["HIGH", "MEDIUM", "LOW"].map((p) => [p.toLowerCase(), priorities.find((r) => r.priority === p)?._count._all ?? 0]));
    const groupsByProject = new Map<string, { total: number; completed: number }>();
    for (const row of projectGroups) {
      if (!row.projectId) continue;
      const group = groupsByProject.get(row.projectId) ?? { total: 0, completed: 0 };
      group.total += row._count._all;
      if (row.status === "COMPLETED") group.completed += row._count._all;
      groupsByProject.set(row.projectId, group);
    }
    const byProject = projects.filter((p) => !p.archived).map((p) => ({
      id: p.id, name: p.name, startDate: p.startDate, deadline: p.deadline,
      people: [p.owner, ...p.members.map((m) => m.user)],
      ...(groupsByProject.get(p.id) ?? { total: 0, completed: 0 }),
    }));
    const workload = members.map(({ user }) => {
      const rows = workloadGroups.filter((r) => r.assigneeId === user.id);
      const completed = rows.find((r) => r.status === "COMPLETED")?._count._all ?? 0;
      return { user, completed, open: rows.reduce((n, r) => n + r._count._all, 0) - completed };
    }).sort((a, b) => b.open - a.open || b.completed - a.completed);
    const daily = new Map<string, { date: string; created: number; completed: number; pending: number }>();
    for (let time = chartStart.getTime(); time < chartEnd.getTime(); time += DAY) {
      const date = dateKey(new Date(time));
      daily.set(date, { date, created: 0, completed: 0, pending: 0 });
    }
    for (const row of createdDates) {
      const point = daily.get(dateKey(row.createdAt));
      if (!point) continue;
      point.created += row._count._all;
      if (row.status !== "COMPLETED") point.pending += row._count._all;
    }
    for (const row of completedDates) {
      if (!row.completedAt) continue;
      const point = daily.get(dateKey(row.completedAt));
      if (point) point.completed += row._count._all;
    }
    const events = [
      ...recent.flatMap((t) => [
        { id: t.id + "-created", date: t.createdAt, description: "Created task", title: t.title, href: "/tasks/" + t.id, user: t.creator },
        ...(t.completedAt ? [{ id: t.id + "-completed", date: t.completedAt, description: "Task completed", title: t.title, href: "/tasks/" + t.id, user: null }] : []),
        ...(t.updatedAt > t.createdAt && (!t.completedAt || t.updatedAt > t.completedAt) ? [{ id: t.id + "-updated", date: t.updatedAt, description: "Task updated", title: t.title, href: "/tasks/" + t.id, user: null }] : []),
      ]),
      ...projects.flatMap((p) => [
        { id: p.id + "-created", date: p.createdAt, description: "Created project", title: p.name, href: "/projects/" + p.id, user: p.owner },
        ...(p.updatedAt > p.createdAt ? [{ id: p.id + "-updated", date: p.updatedAt, description: "Project updated", title: p.name, href: "/projects/" + p.id, user: null }] : []),
      ]),
      ...comments.map((c) => ({ id: c.id, date: c.createdAt, description: "Commented on", title: c.task.title, href: "/tasks/" + c.task.id, user: c.author })),
<<<<<<< HEAD
      ...activity.map((a) => ({ id: a.id, date: a.createdAt, description: a.description, title: a.task.title, href: "/tasks/" + a.task.id, user: a.actor })),
=======
>>>>>>> 91e1e8a0cebd15da6e5153c551d9ab33e4fbd04a
    ].filter((e) => !range || (e.date >= range.from && e.date < range.to)).sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 20);
    return {
      role: actor.role, counts, priority, projectCounts: { total: projects.length, active: byProject.length },
      projectOptions, byProject, workload, memberOptions: members.map((m) => m.user),
      teamStats: { active: members.filter((m) => !m.deactivatedAt).length, total: members.length },
      personal: { assigned: personal.reduce((n, r) => n + r._count._all, 0), completed: statusCount(personal, "COMPLETED") },
      daily: [...daily.values()], previousCreated, previousCompleted, events, today: todayTasks, upcoming, overdue: overdueTasks, urgent, calendar,
      todayDate: dateKey(today), canAssign: projects.some((p) => !p.archived && (actor.role === "ADMIN" || (actor.role === "TEAM_LEAD" && p.owner.id === actor.id))),
    };
  }
}
