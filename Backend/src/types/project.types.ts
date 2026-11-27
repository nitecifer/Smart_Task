import type { UserSummary } from "./user.types.js";

export const TASK_STATUSES = ["TODO", "IN_PROGRESS", "COMPLETED"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

// ---------- Projects ----------

export interface ProjectMemberRecord {
  user: UserSummary;
  createdAt: Date;
}

export interface ProjectRecord {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  archived: boolean;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
  owner: UserSummary;
  members: ProjectMemberRecord[];
}

export interface CreateProjectData {
  name: string;
  description?: string | null;
  color?: string | null;
  ownerId: string;
}

export interface UpdateProjectData {
  name?: string;
  description?: string | null;
  color?: string | null;
  archived?: boolean;
}

// ---------- Tasks ----------

// The parts of a task's project that access rules need.
export interface TaskProjectRef {
  id: string;
  name: string;
  ownerId: string;
  archived: boolean;
  memberIds: string[];
}

export interface TaskRecord {
  id: string;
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
  title: string;
  description?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueDate?: Date | null;
  projectId?: string | null;
  assigneeId?: string | null;
  completedAt?: Date | null;
  userId: string;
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

export interface TaskFilters {
  q?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  projectId?: string;
  dueBefore?: Date;
  dueAfter?: Date;
  page: number;
  pageSize: number;
}

// "Which rows may this person see?" — decided by the access policy,
// turned into a database query by the repository.
export type VisibilityScope = { kind: "all" } | { kind: "user"; userId: string };

// ---------- Comments ----------

export interface CommentRecord {
  id: string;
  body: string;
  taskId: string;
  userId: string;
  createdAt: Date;
  updatedAt: Date;
  author: UserSummary;
}
