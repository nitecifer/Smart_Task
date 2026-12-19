import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { getActor } from "../middleware/requireAuth.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { actorRateLimit } from "../middleware/actorRateLimit.js";
import { auditData } from "../repositories/audit.repository.js";
import { lockOrg } from "../repositories/org-write-lock.js";
import { projectVisibilityWhere } from "../repositories/selects.js";
import { visibilityScope } from "../policies/access.policy.js";
import { executionInput, nextOccurrence, ruleInput } from "../policies/automation.policy.js";
import { automationProject, runExecution, validateRule } from "../services/automation.service.js";
import { ConflictError, NotFoundError } from "../utils/AppError.js";

export function createAutomationRouter(guards: RequestHandler[]) {
  const router = Router();
  router.use(...guards, requirePermission("projects:read", "projects:update"));

  router.get("/", async (req, res) => {
    const actor = getActor(req);
    const projectId = z.string().min(1).max(100).optional().parse(req.query.projectId);
    if (projectId) await automationProject(prisma, actor, projectId);
    const projects = await prisma.project.findMany({ where: { ...projectVisibilityWhere(visibilityScope(actor)), id: projectId, ownerId: actor.role === "ADMIN" ? undefined : actor.id }, select: { id: true, name: true, archived: true, owner: { select: { id: true, name: true } }, members: { take: 100, select: { user: { select: { id: true, name: true } } } } }, orderBy: { name: "asc" } });
    const ruleFilter = { orgId: actor.orgId, projectId: { in: projects.map(project => project.id) } };
    const [rules, executions, metrics, upcoming] = await Promise.all([
      prisma.automationRule.findMany({ where: { ...ruleFilter, deletedAt: null }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 100 }),
      prisma.automationExecution.findMany({ where: { rule: ruleFilter }, include: { rule: { select: { name: true, deletedAt: true, enabled: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 }),
      prisma.automationExecution.groupBy({ by: ["status"], where: { rule: ruleFilter }, _count: true, _avg: { durationMs: true } }),
      prisma.automationRule.findMany({ where: { ...ruleFilter, nextRunAt: { not: null }, deletedAt: null, enabled: true }, select: { id: true, name: true, nextRunAt: true }, orderBy: { nextRunAt: "asc" }, take: 20 }),
    ]);
    const active = await prisma.automationRule.count({ where: { ...ruleFilter, deletedAt: null, enabled: true } });
    res.json({ success: true, data: { projects, rules, executions: executions.map(({ input: _input, ...entry }) => entry), metrics, active, upcoming } });
  });

  const save = (create: boolean): RequestHandler<{ id: string }> => async (req, res) => {
    const actor = getActor(req);
    const input = ruleInput.parse(req.body);
    const rule = await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId);
      const project = await automationProject(tx, actor, input.projectId);
      if (input.enabled) await validateRule(tx, actor, project, input.config);
      const existing = create ? null : await tx.automationRule.findFirst({ where: { id: req.params.id, orgId: actor.orgId, projectId: project.id, deletedAt: null } });
      if (!create && !existing) throw new NotFoundError("Automation rule not found");
      if (create && await tx.automationRule.count({ where: { orgId: actor.orgId, projectId: project.id, deletedAt: null } }) >= 50) throw new ConflictError("A project can have up to 50 automation rules");
      const nextRunAt = input.enabled && input.config.trigger === "RECURRING" ? nextOccurrence(input.config.schedule, new Date(Date.now() - 1)) : null;
      const data = { ...input, ownerId: actor.id, orgId: actor.orgId, nextRunAt };
      const saved = existing ? await tx.automationRule.update({ where: { id: existing.id }, data }) : await tx.automationRule.create({ data });
      await tx.auditLog.create({ data: auditData(actor, existing ? "AUTOMATION_EDITED" : "AUTOMATION_CREATED", saved.id, { projectId: project.id, trigger: input.config.trigger, enabled: input.enabled }) });
      return saved;
    });
    res.status(create ? 201 : 200).json({ success: true, data: { rule } });
  };

  router.post("/", save(true) as RequestHandler);
  router.put("/:id", save(false));

  router.delete("/:id", async (req, res) => {
    const actor = getActor(req);
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId);
      const rule = await tx.automationRule.findFirst({ where: { id: req.params.id, orgId: actor.orgId, deletedAt: null } });
      if (!rule) throw new NotFoundError("Automation rule not found");
      await automationProject(tx, actor, rule.projectId);
      await tx.automationRule.update({ where: { id: rule.id }, data: { enabled: false, deletedAt: new Date(), nextRunAt: null } });
      await tx.auditLog.create({ data: auditData(actor, "AUTOMATION_DELETED", rule.id, { projectId: rule.projectId }) });
    });
    res.json({ success: true, data: {} });
  });

  router.post("/executions/:id/retry", actorRateLimit(15), async (req, res) => {
    const actor = getActor(req);
    const id = z.string().min(1).max(100).parse(req.params.id);
    const execution = await prisma.automationExecution.findFirst({ where: { id, rule: { orgId: actor.orgId, deletedAt: null } }, include: { rule: true } });
    if (!execution) throw new NotFoundError("Execution not found");
    await automationProject(prisma, actor, execution.rule.projectId);
    if (!execution.rule.enabled || execution.status !== "FAILED") throw new ConflictError("Only failed executions of enabled rules can be retried");
    const result = await runExecution(execution.rule, execution.key, executionInput.parse(execution.input), true);
    if (!result) throw new ConflictError("The execution or rule changed. Refresh the dashboard.");
    res.json({ success: true, data: { status: result.status, error: result.error } });
  });
  return router;
}
