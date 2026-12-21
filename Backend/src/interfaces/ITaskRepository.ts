// CONTRACT for "something that can store and load tasks".
import type { UserSummary } from "../types/user.types.js";
import type {
  CreateTaskData,
  TaskQuery,
  TaskRecord,
  UpdateTaskData,
  VisibilityScope,
} from "../types/project.types.js";

export interface TaskCounts {
  all: number;
  todo: number;
  inProgress: number;
  completed: number;
  overdue: number;
}

// Task counts per status for one project.
export interface ProjectProgressRow {
  projectId: string;
  todo: number;
  inProgress: number;
  completed: number;
}

export interface TaskInsights {
  createdSince: number; // created in the period
  completedSince: number; // moved to Completed in the period
  dueToday: number; // open and due today
  priority: { high: number; medium: number; low: number };
}

export interface WorkloadRow {
  user: UserSummary;
  open: number;
  completed: number;
}

export interface ITaskRepository {
  findById(orgId: string, id: string): Promise<TaskRecord | null>;
  list(scope: VisibilityScope, filters: TaskQuery): Promise<{ tasks: TaskRecord[]; total: number }>;
  create(data: CreateTaskData, activity?: { actorId: string; description: string }[]): Promise<TaskRecord>;
  update(orgId: string, id: string, data: UpdateTaskData, activity?: { actorId: string; description: string }[], expectedUpdatedAt?: Date): Promise<TaskRecord>;
  delete(id: string, actor: import("../types/user.types.js").Actor): Promise<void>;
  /** Clears the assignee on every task in a project assigned to this user. */
  unassignInProject(orgId: string, projectId: string, userId: string): Promise<void>;
  counts(scope: VisibilityScope, overdueBefore: Date): Promise<TaskCounts>;
  dueSoon(scope: VisibilityScope, now: Date, until: Date, limit: number): Promise<TaskRecord[]>;
  recentlyUpdated(scope: VisibilityScope, limit: number): Promise<TaskRecord[]>;
  /** Status counts for each non-archived project with visible tasks. */
  progressByProject(scope: VisibilityScope): Promise<ProjectProgressRow[]>;
  /** Open (not completed) tasks assigned to this user, soonest due first. */
  openAssignedTo(scope: VisibilityScope, limit: number): Promise<TaskRecord[]>;
  insights(scope: VisibilityScope, since: Date, dayStart: Date, dayEnd: Date): Promise<TaskInsights>;
  /** Every task due between the two times (any status). */
  dueBetween(scope: VisibilityScope, start: Date, end: Date, limit: number): Promise<TaskRecord[]>;
  /** Open and completed task counts per assignee, busiest first. */
  workload(scope: VisibilityScope, limit: number): Promise<WorkloadRow[]>;
}
