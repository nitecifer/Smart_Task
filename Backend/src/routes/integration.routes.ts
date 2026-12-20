import { Router, raw, type RequestHandler } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { getActor } from "../middleware/requireAuth.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { actorRateLimit } from "../middleware/actorRateLimit.js";
import { auditData } from "../repositories/audit.repository.js";
import { activeActor } from "../repositories/notification.repository.js";
import { lockOrg } from "../repositories/org-write-lock.js";
import { projectVisibilityWhere } from "../repositories/selects.js";
import { canEditTask, visibilityScope } from "../policies/access.policy.js";
import { hasPermission } from "../policies/permissions.js";
import { validateTransition } from "../policies/workflow.policy.js";
import type { Actor } from "../types/user.types.js";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "../utils/AppError.js";
import { authorizationUrl, configured, exchange, hash, nonce, providerSchema, seal, unseal, validDestination, validSignature, ProviderError } from "../integrations/providers.js";
import { enqueueTask } from "../integrations/sync.js";

const id = z.string().min(1).max(100);
const noStore: RequestHandler = (_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); };
const publicFields = { id: true, projectId: true, provider: true, destination: true, includeTitle: true, enabled: true } as const;

async function findProject(tx: Prisma.TransactionClient, actor: Actor, projectId: string) {
  const project = await tx.project.findFirst({ where: { ...projectVisibilityWhere(visibilityScope(actor)), id: projectId }, select: { id: true, archived: true } });
  if (!project) throw new NotFoundError("Project not found");
  return project;
}

async function connectionFor(tx: Prisma.TransactionClient, actor: Actor, key: string, lock = false) {
  if (lock) await tx.$queryRaw`SELECT id FROM "IntegrationConnection" WHERE id = ${key} AND "orgId" = ${actor.orgId} FOR UPDATE`;
  const connection = await tx.integrationConnection.findFirst({ where: { id: key, orgId: actor.orgId } });
  if (!connection) throw new NotFoundError("Integration not found");
  await findProject(tx, actor, connection.projectId);
  return connection;
}

export function createIntegrationRouter(guards: RequestHandler[], request: typeof fetch = fetch) {
  const router = Router();
  router.use(...guards, noStore, requirePermission("roles:manage", "projects:read", "tasks:read"));

  router.get("/", async (req, res) => {
    const actor = getActor(req);
    const projects = await prisma.project.findMany({ where: projectVisibilityWhere(visibilityScope(actor)), select: { id: true, name: true, archived: true }, orderBy: { name: "asc" } });
    const rows = await prisma.integrationConnection.findMany({ where: { orgId: actor.orgId, projectId: { in: projects.map(project => project.id) } }, select: { ...publicFields, webhookSecret: true, jobs: { orderBy: { updatedAt: "desc" }, take: 10, select: { taskId: true, status: true, error: true, attempts: true } } } });
    res.json({ success: true, data: { projects, providers: providerSchema.options.map(provider => ({ provider, configured: configured(provider) })), connections: rows.map(({ webhookSecret, ...row }) => ({ ...row, webhookConfigured: !!webhookSecret })) } });
  });

  router.use(actorRateLimit(45));

  router.post("/oauth/:provider", async (req, res) => {
    const actor = getActor(req);
    const provider = providerSchema.parse(req.params.provider);
    const { projectId } = z.object({ projectId: id }).strict().parse(req.body);
    const state = nonce();
    const verifier = nonce();
    let url: string;
    try { url = authorizationUrl(provider, state, verifier); }
    catch { throw new AppError(503, "Provider credentials are unavailable"); }
    const project = await findProject(prisma, actor, projectId);
    if (project.archived) throw new ConflictError("Restore the project before connecting an integration");
    await prisma.integrationOAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await prisma.integrationOAuthState.create({ data: { id: hash(state), orgId: actor.orgId, userId: actor.id, provider, projectId, verifier: seal(verifier, hash(state)), expiresAt: new Date(Date.now() + 600000) } });
    res.json({ success: true, data: { url } });
  });

  router.post("/oauth/:provider/complete", async (req, res) => {
    const actor = getActor(req);
    const provider = providerSchema.parse(req.params.provider);
    const { state, code } = z.object({ state: z.string().regex(/^[\w-]{43}$/), code: z.string().min(1).max(3000) }).strict().parse(req.body);
    const stateId = hash(state);
    const claim = await prisma.integrationOAuthState.findFirst({ where: { id: stateId, orgId: actor.orgId, userId: actor.id, provider, expiresAt: { gt: new Date() } } });
    if (!claim || !(await prisma.integrationOAuthState.deleteMany({ where: { id: stateId, expiresAt: { gt: new Date() } } })).count) throw new ForbiddenError("Authorization session expired or already used. Start the connection again.");
    let credentials;
    try { credentials = await exchange(provider, { code, verifier: unseal(claim.verifier, stateId) }, request); }
    catch { throw new AppError(502, "Provider authorization failed. Start the connection again."); }
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId, actor.id);
      const project = await findProject(tx, actor, claim.projectId);
      if (project.archived) throw new ConflictError("Project is archived");
      const where = { orgId_projectId_provider: { orgId: actor.orgId, projectId: project.id, provider } };
      const existing = await tx.integrationConnection.findUnique({ where });
      const key = existing?.id ?? nonce();
      const secured = seal(JSON.stringify(credentials), key);
      await tx.integrationConnection.upsert({ where, create: { id: key, orgId: actor.orgId, projectId: project.id, provider, ownerId: actor.id, credentials: secured, enabled: false, destination: provider === "slack" ? "Authorized Slack channel" : provider === "google" ? "primary" : "" }, update: { credentials: secured, ownerId: actor.id, enabled: false } });
      await tx.auditLog.create({ data: auditData(actor, "INTEGRATION_CONNECTED", key, { provider, projectId: project.id }) });
    });
    res.json({ success: true, data: {} });
  });

  router.patch("/:id", async (req, res) => {
    const actor = getActor(req);
    const input = z.object({ destination: z.string().trim().max(280), includeTitle: z.boolean(), enabled: z.boolean() }).strict().parse(req.body);
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId, actor.id);
      const c = await connectionFor(tx, actor, id.parse(req.params.id), true);
      let destination: string;
      try { destination = !input.enabled && !input.destination ? c.destination : validDestination(providerSchema.parse(c.provider), input.destination); }
      catch { throw new AppError(400, "Enter a valid destination for the provider"); }
      if (destination !== c.destination && await tx.integrationJob.count({ where: { connectionId: c.id, externalId: { not: null } } })) throw new ConflictError("Disconnect this integration before changing a destination with linked tasks");
      const project = await findProject(tx, actor, c.projectId);
      if (input.enabled && project.archived) throw new ConflictError("Project is archived");
      await tx.integrationConnection.update({ where: { id: c.id }, data: { ...input, destination } });
      await tx.auditLog.create({ data: auditData(actor, "INTEGRATION_SETTINGS_CHANGED", c.id, { enabled: input.enabled, includeTitle: input.includeTitle }) });
    });
    res.json({ success: true, data: {} });
  });

  router.post("/:id/retry/:taskId", async (req, res) => {
    const c = await connectionFor(prisma, getActor(req), id.parse(req.params.id));
    if (!c.enabled) throw new ConflictError("Enable the integration before retrying a delivery");
    const result = await prisma.integrationJob.updateMany({ where: { connectionId: c.id, taskId: id.parse(req.params.taskId), status: "FAILED" }, data: { status: "PENDING", readyAt: new Date(), attempts: 0, error: null } });
    if (!result.count) throw new NotFoundError("Failed delivery not found");
    res.json({ success: true, data: {} });
  });

  router.put("/:id/webhook", async (req, res) => {
    const actor = getActor(req);
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    const secret = enabled ? nonce() : null;
    const key = id.parse(req.params.id);
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId, actor.id);
      const c = await connectionFor(tx, actor, key, true);
      if (c.provider !== "github") throw new NotFoundError("Incoming webhooks are available for GitHub issues");
      await tx.integrationConnection.update({ where: { id: c.id }, data: { webhookSecret: secret ? seal(secret, `${c.id}:webhook`) : null } });
      await tx.auditLog.create({ data: auditData(actor, enabled ? "INTEGRATION_WEBHOOK_ROTATED" : "INTEGRATION_WEBHOOK_DISABLED", c.id) });
    });
    res.json({ success: true, data: { secret, path: `/integrations/webhooks/github/${key}` } });
  });

  router.delete("/:id", async (req, res) => {
    const actor = getActor(req);
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId, actor.id);
      const c = await connectionFor(tx, actor, id.parse(req.params.id), true);
      await tx.integrationConnection.delete({ where: { id: c.id } });
      await tx.auditLog.create({ data: auditData(actor, "INTEGRATION_DISCONNECTED", c.id) });
    });
    res.json({ success: true, data: {} });
  });
  return router;
}

export function createIntegrationWebhookRouter() {
  const router = Router();
  router.post("/github/:id", noStore, raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
    const key = id.parse(req.params.id);
    const payload: unknown = req.body;
    const c = await prisma.integrationConnection.findFirst({ where: { id: key, provider: "github", enabled: true }, select: { webhookSecret: true } });
    if (!c?.webhookSecret || !Buffer.isBuffer(payload) || !validSignature(payload, unseal(c.webhookSecret, `${key}:webhook`), req.header("X-Hub-Signature-256"))) throw new ForbiddenError("Invalid webhook signature");
    if (req.header("X-GitHub-Event") !== "issues") { res.sendStatus(204); return; }
    z.string().regex(/^[\w-]{1,100}$/).parse(req.header("X-GitHub-Delivery"));
    const signedText = payload.toString("utf8");
    let parsed: unknown;
    try { parsed = JSON.parse(signedText); } catch { throw new AppError(400, "Invalid webhook payload"); }
    const data = z.object({ action: z.string(), repository: z.object({ full_name: z.string() }), issue: z.object({ number: z.number().int().positive(), updated_at: z.iso.datetime() }) }).parse(parsed);
    if (!["closed", "reopened"].includes(data.action)) { res.sendStatus(204); return; }
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "IntegrationConnection" WHERE id = ${key} FOR NO KEY UPDATE`;
      const integration = await tx.integrationConnection.findUnique({ where: { id: key } });
      if (!integration?.enabled || integration.webhookSecret !== c.webhookSecret || integration.destination !== data.repository.full_name.toLowerCase()) throw new ForbiddenError("Webhook destination changed");
      const scope = { connectionId: key, deliveryId: hash(payload) };
      if (!(await tx.integrationDelivery.createMany({ data: [scope], skipDuplicates: true })).count) return;
      const job = await tx.integrationJob.findFirst({ where: { connectionId: key, externalId: String(data.issue.number) } });
      if (!job || job.status === "PENDING") return;
      const actor = await activeActor(tx, integration.orgId, integration.ownerId);
      if (!actor || !hasPermission(actor, "roles:manage") || !hasPermission(actor, "tasks:read") || !hasPermission(actor, "projects:read")) throw new ForbiddenError("Connection owner is no longer authorized");
      const project = await findProject(tx, actor, integration.projectId);
      const task = await tx.task.findFirst({ where: { id: job.taskId, orgId: integration.orgId, projectId: project.id }, include: { project: { include: { members: { select: { userId: true } } } } } });
      if (!task || !task.project || project.archived || Date.parse(data.issue.updated_at) + 999 < task.updatedAt.getTime()) return;
      const status = data.action === "closed" ? "COMPLETED" : "TODO";
      if (task.status === status || (data.action === "reopened" && task.status !== "COMPLETED")) return;
      if (!canEditTask(actor, { ...task, project: { ...task.project, memberIds: task.project.members.map(member => member.userId) } })) throw new ForbiddenError();
      await validateTransition(tx, task.id, task.projectId, task.status, status);
      const updated = await tx.task.updateMany({ where: { id: task.id, updatedAt: task.updatedAt }, data: { status, completedAt: status === "COMPLETED" ? new Date() : null } });
      if (!updated.count) throw new ConflictError("Task changed during webhook processing");
      await tx.taskActivity.create({ data: { taskId: task.id, actorId: actor.id, description: "Status synchronized from GitHub" } });
      await enqueueTask(tx, task, "TASK_UPDATED", key);
    });
    res.sendStatus(204);
  });
  return router;
}
