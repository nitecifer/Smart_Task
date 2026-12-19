import { z } from "zod";
import { statuses } from "./workflow.policy.js";

const status = z.enum(statuses);
export const priorities = ["LOW", "MEDIUM", "HIGH"] as const;
const priority = z.enum(priorities);
const identifier = z.string().min(1).max(100);
const conditions = z.object({ status: status.optional(), priority: priority.optional() }).strict().default({});

export const ruleConfig = z.discriminatedUnion("trigger", [
  z.object({ trigger: z.enum(["TASK_CREATED", "TASK_UPDATED"]), conditions, action: z.object({ status: status.optional(), priority: priority.optional(), assigneeId: identifier.optional() }).strict().refine(a => a.status || a.priority || a.assigneeId, "Choose a task action") }).strict(),
  z.object({ trigger: z.literal("DEADLINE"), conditions, hoursBefore: z.number().int().min(1).max(168), action: z.object({ notify: z.enum(["ASSIGNEE", "PROJECT_TEAM"]) }).strict() }).strict(),
  z.object({ trigger: z.literal("RECURRING"), schedule: z.object({ frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY", "CUSTOM"]), startAt: z.iso.datetime(), everyMinutes: z.number().int().min(5).max(525600).optional() }).strict().refine(s => s.frequency !== "CUSTOM" || s.everyMinutes !== undefined, "Enter the custom interval"), action: z.object({ title: z.string().trim().min(1).max(200), priority: priority.default("MEDIUM"), assigneeId: identifier.optional() }).strict() }).strict(),
]);

export const ruleInput = z.object({ name: z.string().trim().min(1).max(80), projectId: identifier, enabled: z.boolean(), config: ruleConfig }).strict();
export const executionInput = z.object({ taskId: identifier.optional(), status: status.optional(), priority: priority.optional(), scheduledAt: z.iso.datetime().optional(), dueAt: z.iso.datetime().optional() }).strict();
export type RuleConfig = z.infer<typeof ruleConfig>;
export type ExecutionInput = z.infer<typeof executionInput>;

export function nextOccurrence(schedule: Extract<RuleConfig, { trigger: "RECURRING" }>["schedule"], after: Date): Date {
  const start = new Date(schedule.startAt);
  if (start > after) return start;
  if (schedule.frequency !== "MONTHLY") {
    const minutes = schedule.frequency === "DAILY" ? 1440 : schedule.frequency === "WEEKLY" ? 10080 : schedule.everyMinutes!;
    const interval = minutes * 60000;
    return new Date(start.getTime() + (Math.floor((after.getTime() - start.getTime()) / interval) + 1) * interval);
  }
  const offset = (after.getUTCFullYear() - start.getUTCFullYear()) * 12 + after.getUTCMonth() - start.getUTCMonth();
  function monthAt(index: number) {
    const date = new Date(start);
    date.setUTCDate(1);
    date.setUTCMonth(start.getUTCMonth() + index);
    const lastDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(start.getUTCDate(), lastDate));
    return date;
  }
  const possible = monthAt(offset);
  return possible > after ? possible : monthAt(offset + 1);
}
