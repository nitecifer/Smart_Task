// Zod schemas for projects, tasks, comments and admin requests.
// Never trust data coming from the browser — always validate it.
import { z } from "zod";
import { TASK_PRIORITIES, TASK_STATUSES } from "../types/project.types.js";
import { ROLES } from "../types/user.types.js";

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

// Accepts "2026-12-01" or a full ISO timestamp; null clears the date.
const dateInput = z
  .union([
    z.null(),
    z
      .string()
      .refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date")
      .transform((s) => new Date(s)),
  ])
  .optional();

const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colour must look like #2f6fdb")
  .nullable()
  .optional();

const nonEmpty = (v: object) => Object.keys(v).length > 0;

// ---------- Projects ----------

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  description: optionalText(1000),
  color,
  startDate: dateInput,
  deadline: dateInput,
  isPrivate: z.boolean().optional(),
  // People in the org to add to the project straight away ("Assign to").
  memberIds: z.array(z.string().min(1)).max(100, "You can add up to 100 people at once").optional(),
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100).optional(),
    description: optionalText(1000),
    color,
    archived: z.boolean().optional(),
    startDate: dateInput,
    deadline: dateInput,
  })
  .refine(nonEmpty, "Nothing to update");

export const listProjectsQuery = z.object({
  archived: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
});

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Invalid email format")),
});

// ---------- Tasks ----------

export const createTaskSchema = z.object({
  subtasks: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
  title: z.string().trim().min(1, "Title is required").max(200),
  description: optionalText(5000),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  dueDate: dateInput,
  projectId: z.string().min(1).nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
});

// Moving a task to another project isn't supported, so projectId is left out.
export const updateTaskSchema = z
  .object({
    expectedUpdatedAt: z.iso.datetime().optional(),
    title: z.string().trim().min(1, "Title is required").max(200).optional(),
    description: optionalText(5000),
    status: z.enum(TASK_STATUSES).optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    dueDate: dateInput,
    assigneeId: z.string().min(1).nullable().optional(),
  })
  .refine(nonEmpty, "Nothing to update");

// "?x=A,B" (or just "?x=A") → ["A","B"], rejecting anything not in `allowed`.
function csvOf<T extends string>(allowed: readonly T[], label: string) {
  return z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const parts = [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))];
      const unknown = parts.filter((p) => !(allowed as readonly string[]).includes(p));
      if (unknown.length) {
        ctx.addIssue({ code: "custom", message: `Unknown ${label}: ${unknown.join(", ")}` });
        return z.NEVER;
      }
      return parts.length ? (parts as T[]) : undefined;
    });
}

export const DUE_FILTERS = ["overdue", "today", "week", "none"] as const;

export const listTasksQuery = z.object({
  q: z.string().trim().max(200).optional(),
  // One or several, comma-separated: ?status=TODO,IN_PROGRESS
  status: csvOf(TASK_STATUSES, "status"),
  priority: csvOf(TASK_PRIORITIES, "priority"),
  // A project id, or "none" for personal tasks (no project)
  projectId: z.string().min(1).optional(),
  // "me", "none" (unassigned) or a user id
  assignee: z.string().min(1).optional(),
  // overdue | today | week (next 7 days) | none (no due date)
  due: z.enum(DUE_FILTERS).optional(),
  dueBefore: z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date").transform((s) => new Date(s)).optional(),
  dueAfter: z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date").transform((s) => new Date(s)).optional(),
  createdAfter: z.iso.date().transform((s) => new Date(s)).optional(),
  createdBefore: z.iso.date().transform((s) => new Date(s)).optional(),
  personal: z.enum(["true", "false"]).optional().transform((s) => s === "true"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const dashboardQuery = z.object({
  period: z.enum(["all", "today", "7d", "30d", "month", "custom"]).default("all"),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  projectId: z.string().max(100).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  assignee: z.string().max(100).optional(),
}).refine((q) => q.period !== "custom" || (q.from && q.to && q.from <= q.to &&
  Date.parse(q.to) - Date.parse(q.from) <= 366 * 86400000), "Choose a valid date range of at most one year");

// ---------- Comments ----------

export const commentSchema = z.object({
  parentId: z.string().min(1).max(100).optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
  body: z.string().trim().min(1, "Comment can't be empty").max(2000),
});

// ---------- Organizations ----------

export const orgNameSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
});

export const membersQuery = z.object({
  q: z.string().trim().max(200).optional(),
  // One role or several, comma-separated: ?role=ADMIN,TEAM_LEAD
  role: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const parts = [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))];
      const unknown = parts.filter((p) => !(ROLES as readonly string[]).includes(p));
      if (unknown.length) {
        ctx.addIssue({ code: "custom", message: `Unknown role: ${unknown.join(", ")}` });
        return z.NEVER;
      }
      return parts.length ? (parts as (typeof ROLES)[number][]) : undefined;
    }),
  status: z.enum(["active", "deactivated"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

export const memberStatusSchema = z.object({
  active: z.boolean(),
});

export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Invalid email format")),
  role: z.enum(ROLES),
});

export const setRoleSchema = z.object({
  role: z.enum(ROLES),
});

