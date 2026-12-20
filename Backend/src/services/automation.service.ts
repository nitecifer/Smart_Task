import type { AutomationRule, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { enqueueTask } from "../integrations/sync.js";
import { canAssignTasks, canCreateTaskIn, canEditProject, canEditTask, canViewProject, canViewTask } from "../policies/access.policy.js";
import { hasPermission } from "../policies/permissions.js";
import { executionInput, nextOccurrence, ruleConfig, type ExecutionInput, type RuleConfig } from "../policies/automation.policy.js";
import { validateTransition } from "../policies/workflow.policy.js";
import { activeActor, notify } from "../repositories/notification.repository.js";
import { lockOrg } from "../repositories/org-write-lock.js";
import type { Actor } from "../types/user.types.js";
import { AppError, BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../utils/AppError.js";

export async function automationProject(tx: Prisma.TransactionClient, actor: Actor, id: string) {
  const project = await tx.project.findFirst({ where: { id, orgId: actor.orgId }, include: { members: { select: { userId: true } } } });
  if (!project) throw new NotFoundError("Project not found");
  const context = { ...project, memberIds: project.members.map(member => member.userId) };
  if (!canViewProject(actor, context)) throw new NotFoundError("Project not found");
  if (!canEditProject(actor, context)) throw new ForbiddenError();
  return context;
}

async function validateAssignee(tx: Prisma.TransactionClient, actor: Actor, project: Awaited<ReturnType<typeof automationProject>>, userId: string) {
  if (!canAssignTasks(actor, project)) throw new ForbiddenError("Your role cannot assign tasks in this project");
  const recipient = await activeActor(tx, actor.orgId, userId);
  if (!recipient || (userId !== project.ownerId && !project.memberIds.includes(userId)) || !hasPermission(recipient, "tasks:read") || !hasPermission(recipient, "tasks:update") || recipient.role === "VIEWER") throw new BadRequestError("Choose an active project member who can work on tasks");
}

export async function validateRule(tx: Prisma.TransactionClient, actor: Actor, project: Awaited<ReturnType<typeof automationProject>>, config: RuleConfig) {
  if (project.archived) throw new ConflictError("This project is archived");
  if (config.trigger === "RECURRING") {
    if (!canCreateTaskIn(actor, project)) throw new ForbiddenError("You cannot create tasks in this project");
  } else if (!hasPermission(actor, "tasks:read") || (config.trigger !== "DEADLINE" && !hasPermission(actor, "tasks:update"))) throw new ForbiddenError();
  if ("assigneeId" in config.action && config.action.assigneeId) await validateAssignee(tx, actor, project, config.action.assigneeId);
}

async function applyRule(tx: Prisma.TransactionClient, rule: AutomationRule, config: RuleConfig, input: ExecutionInput, key: string) {
  const actor = await activeActor(tx, rule.orgId, rule.ownerId);
  if (!actor) throw new ForbiddenError("The rule owner no longer has organization access");
  const project = await automationProject(tx, actor, rule.projectId);
  await validateRule(tx, actor, project, config);
  if (config.trigger === "RECURRING") {
    if (!input.scheduledAt) return false;
    const task = await tx.task.create({ data: { orgId: rule.orgId, projectId: project.id, userId: actor.id, dueDate: new Date(input.scheduledAt), ...config.action, activities: { create: { actorId: actor.id, description: "Created by recurring automation" } } } });
    await enqueueTask(tx, task, "TASK_CREATED");
    if (task.assigneeId && task.assigneeId !== actor.id) await notify(tx, { orgId: rule.orgId, userId: task.assigneeId, taskId: task.id, category: "TASK", message: "A recurring task was assigned to you", dedupeKey: `automation:${rule.id}:${key}` });
    return true;
  }
  if (!input.taskId) return false;
  if ((config.conditions.status && input.status !== config.conditions.status) || (config.conditions.priority && input.priority !== config.conditions.priority)) return false;
  const task = await tx.task.findFirst({ where: { id: input.taskId, orgId: rule.orgId, projectId: project.id } });
  if (!task) return false;
  const context = { ...task, project };
  if (!canViewTask(actor, context)) throw new ForbiddenError("The rule owner cannot see this task");
  if (config.trigger === "DEADLINE") {
    if (task.status === "COMPLETED" || task.dueDate?.toISOString() !== input.dueAt) return false;
    const users = config.action.notify === "ASSIGNEE" ? [task.assigneeId ?? task.userId] : [...new Set([project.ownerId, ...project.memberIds])];
    for (const userId of users) await notify(tx, { orgId: rule.orgId, userId, taskId: task.id, category: "DEADLINE", message: "A task deadline is approaching", dedupeKey: `deadline:${task.id}:${input.dueAt}` });
    return true;
  }
  if (!canEditTask(actor, context)) throw new ForbiddenError("The rule owner cannot edit this task");
  const { status, priority, assigneeId } = config.action;
  if ((!status || status === task.status) && (!priority || priority === task.priority) && (!assigneeId || assigneeId === task.assigneeId)) return false;
  await validateTransition(tx, task.id, task.projectId, task.status, status);
  await tx.task.update({ where: { id: task.id }, data: {
    status, priority, assigneeId,
    completedAt: status && status !== task.status ? status === "COMPLETED" ? new Date() : null : undefined,
    activities: { create: { actorId: actor.id, description: "Updated by automation: " + rule.name } },
  } });
  await enqueueTask(tx, task, "TASK_UPDATED");
  if (assigneeId && assigneeId !== task.assigneeId && assigneeId !== actor.id) await notify(tx, { orgId: rule.orgId, userId: assigneeId, taskId: task.id, category: "TASK", message: "An automation assigned a task to you", dedupeKey: `automation:${rule.id}:${key}` });
  return true;
}

export async function runExecution(rule: AutomationRule, key: string, input: ExecutionInput, retry = false) {
  const started = Date.now();
  const where = { ruleId_key: { ruleId: rule.id, key } };
  const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : undefined;
  const advance = async (tx: Prisma.TransactionClient, current: AutomationRule, config: RuleConfig) => {
    if (scheduledAt && !retry && config.trigger === "RECURRING") {
      await tx.automationRule.updateMany({ where: { id: current.id, nextRunAt: scheduledAt }, data: { nextRunAt: nextOccurrence(config.schedule, new Date()) } });
    }
  };
  try {
    return await prisma.$transaction(async tx => {
      await lockOrg(tx, rule.orgId);
      const current = await tx.automationRule.findUniqueOrThrow({ where: { id: rule.id } });
      if (!current.enabled || current.deletedAt || current.updatedAt.getTime() !== rule.updatedAt.getTime()) return;
      const existing = await tx.automationExecution.findUnique({ where });
      if (retry ? existing?.status !== "FAILED" : !!existing) return;
      const config = ruleConfig.parse(current.config);
      const applied = await applyRule(tx, current, config, input, key);
      const result = { status: applied ? "SUCCEEDED" : "SKIPPED", error: null, durationMs: Date.now() - started };
      const row = await tx.automationExecution.upsert({ where, create: { ruleId: rule.id, key, input, ...result }, update: { ...result, attempts: { increment: 1 } } });
      await advance(tx, current, config);
      return row;
    }, { timeout: 15000 });
  } catch (error) {
    return prisma.$transaction(async tx => {
      await lockOrg(tx, rule.orgId);
      const current = await tx.automationRule.findUniqueOrThrow({ where: { id: rule.id } });
      const existing = await tx.automationExecution.findUnique({ where });
      if (!current.enabled || current.deletedAt || current.updatedAt.getTime() !== rule.updatedAt.getTime() || (retry ? existing?.status !== "FAILED" : !!existing)) return;
      const result = { status: "FAILED", error: error instanceof AppError ? error.message : "Execution failed. Check the worker logs and retry.", durationMs: Date.now() - started };
      if (!(error instanceof AppError)) console.error("Automation execution failed", rule.id, error instanceof Error ? error.name : "UnknownError");
      const row = await tx.automationExecution.upsert({ where, create: { ruleId: rule.id, key, input, ...result }, update: { ...result, attempts: { increment: 1 } } });
      await notify(tx, { orgId: current.orgId, userId: current.ownerId, projectId: current.projectId, category: "SYSTEM", message: "An automation failed. Review the execution in the automation dashboard.", dedupeKey: `automation-failure:${row.id}` });
      await advance(tx, current, ruleConfig.parse(current.config));
      return row;
    });
  }
}

export async function processAutomation(now = new Date()) {
  const events = await prisma.automationEvent.findMany({ where: { processedAt: null }, orderBy: { createdAt: "asc" }, take: 50 });
  for (const event of events) {
    const rules = await prisma.automationRule.findMany({ where: { orgId: event.orgId, projectId: event.projectId, enabled: true, deletedAt: null, createdAt: { lte: event.createdAt }, config: { path: ["trigger"], equals: event.trigger } } });
    const input = executionInput.parse({ ...event.snapshot as object, taskId: event.taskId });
    for (const rule of rules) await runExecution(rule, `event:${event.id}`, input);
    await prisma.automationEvent.updateMany({ where: { id: event.id, processedAt: null }, data: { processedAt: now } });
  }
  const scheduled = await prisma.automationRule.findMany({ where: { enabled: true, deletedAt: null, nextRunAt: { lte: now } }, orderBy: { nextRunAt: "asc" }, take: 50 });
  for (const rule of scheduled) {
    const at = rule.nextRunAt!.toISOString();
    await runExecution(rule, `schedule:${at}`, { scheduledAt: at });
  }
  const reminders = await prisma.automationRule.findMany({ where: { enabled: true, deletedAt: null, config: { path: ["trigger"], equals: "DEADLINE" } }, orderBy: { id: "asc" } });
  for (const rule of reminders) {
    const config = ruleConfig.parse(rule.config);
    if (config.trigger !== "DEADLINE") continue;
    const windowEnds = new Date(now.getTime() + config.hoursBefore * 3600000);
    const due = await prisma.task.findMany({ where: { orgId: rule.orgId, projectId: rule.projectId, status: config.conditions.status ?? { not: "COMPLETED" }, priority: config.conditions.priority, dueDate: { gte: now, lte: windowEnds } }, select: { id: true, status: true, priority: true, dueDate: true }, orderBy: { dueDate: "asc" } });
    const logged = new Set((await prisma.automationExecution.findMany({ where: { ruleId: rule.id, key: { startsWith: "deadline:" }, createdAt: { gte: new Date(now.getTime() - 8 * 86400000) } }, select: { key: true } })).map(row => row.key));
    for (const task of due.filter(task => !logged.has(`deadline:${task.id}:${task.dueDate!.toISOString()}`)).slice(0, 50)) {
      const dueAt = task.dueDate!.toISOString();
      await runExecution(rule, `deadline:${task.id}:${dueAt}`, { taskId: task.id, status: task.status, priority: task.priority, dueAt });
    }
  }
  await prisma.automationEvent.deleteMany({ where: { processedAt: { lt: new Date(now.getTime() - 7 * 86400000) } } });
}
