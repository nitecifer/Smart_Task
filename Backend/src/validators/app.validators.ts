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
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100).optional(),
    description: optionalText(1000),
    color,
    archived: z.boolean().optional(),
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
    title: z.string().trim().min(1, "Title is required").max(200).optional(),
    description: optionalText(5000),
    status: z.enum(TASK_STATUSES).optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    dueDate: dateInput,
    assigneeId: z.string().min(1).nullable().optional(),
  })
  .refine(nonEmpty, "Nothing to update");

export const listTasksQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  projectId: z.string().min(1).optional(),
  dueBefore: z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date").transform((s) => new Date(s)).optional(),
  dueAfter: z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Invalid date").transform((s) => new Date(s)).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

// ---------- Comments ----------

export const commentSchema = z.object({
  body: z.string().trim().min(1, "Comment can't be empty").max(2000),
});

// ---------- Admin ----------

export const listUsersQuery = z.object({
  q: z.string().trim().max(200).optional(),
});

export const setRoleSchema = z.object({
  role: z.enum(ROLES),
});

export const setStatusSchema = z.object({
  isActive: z.boolean(),
});
