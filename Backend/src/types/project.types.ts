import type { Role, UserSummary } from "./user.types.js";

// Someone shown inside a project, with their role in that project's org.
// `active` is false when an Admin has deactivated them in this org.
export type ProjectPerson = UserSummary & { role: Role; active: boolean; permissions?: import("../policies/permissions.js").Permission[] };

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "COMPLETED"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

// ---------- Projects ----------

export interface ProjectMemberRecord {
  user: ProjectPerson;
  createdAt: Date;
}

export interface ProjectRecord {
  workflow?: import("@prisma/client").Prisma.JsonValue;
  id: string;
  orgId: string;
  name: string;
  description: string | null;
  color: string | null;
  archived: boolean;
  isPrivate: boolean;
  startDate: Date | null;
  deadline: Date | null;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
  owner: ProjectPerson;
  members: ProjectMemberRecord[];
}

export interface CreateProjectData {
  name: string;
  description?: string | null;
  color?: string | null;
  ownerId: string;
  orgId: string;
  isPrivate?: boolean;
  startDate?: Date | null;
  deadline?: Date | null;
  memberIds?: string[]; // people added to the project right away
}

export interface UpdateProjectData {
  name?: string;
  description?: string | null;
  color?: string | null;
  archived?: boolean;
  startDate?: Date | null;
  deadline?: Date | null;
}

// ---------- Tasks ----------

// The parts of a task's project that access rules need.
export interface TaskProjectRef {
  id: string;
  name: string;
  ownerId: string;
  archived: boolean;
  isPrivate: boolean;
  memberIds: string[];
}

export interface TaskRecord {
  id: string;
  orgId: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: Date | null;
  projectId: string | null;
  userId: string;
  assigneeId: string | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  creator: UserSummary;
  assignee: UserSummary | null;
  project: TaskProjectRef | null;
}

export interface CreateTaskData {
  subtasks?: string[];
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: Date | null;
  projectId?: string | null;
  assigneeId?: string | null;
  completedAt?: Date | null;
  userId: string;
  orgId: string;
}

export interface UpdateTaskData {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: Date | null;
  assigneeId?: string | null;
  completedAt?: Date | null;
}

// What the API accepts (?status=TODO,IN_PROGRESS&assignee=me&due=overdue ...).
export interface TaskFilters {
  q?: string;
  status?: TaskStatus[];
  priority?: TaskPriority[];
  projectId?: string; // an id, or "none" = personal tasks
  assignee?: string; // "me", "none" or a user id
  due?: "overdue" | "today" | "week" | "none";
  dueBefore?: Date;
  dueAfter?: Date;
  createdAfter?: Date;
  createdBefore?: Date;
  personal?: boolean;
  page: number;
  pageSize: number;
}

// The same filters turned into plain conditions for the repository
// ("me" → your id, "overdue" → before today and not done, ...).
export interface TaskQuery {
  q?: string;
  status?: TaskStatus[];
  priority?: TaskPriority[];
  projectId?: string | null; // null = no project
  assigneeId?: string | null; // null = unassigned
  dueGte?: Date;
  dueLte?: Date;
  dueLt?: Date;
  noDueDate?: boolean;
  notCompleted?: boolean;
  createdAfter?: Date;
  createdBefore?: Date;
  personalUserId?: string;
  page: number;
  pageSize: number;
}

// "Which rows may this person see?" — decided by the access policy,
// turned into a database query by the repository.
// Always limited to one organization.
export type VisibilityScope = { kind: "all" | "user"; orgId: string; userId: string };

// ---------- Comments ----------

export interface CommentRecord {
  parentId: string | null;
  id: string;
  body: string;
  taskId: string;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
  author: UserSummary;
}
