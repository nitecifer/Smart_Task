import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { visibilityScope } from "../policies/access.policy.js";
import { hasPermission } from "../policies/permissions.js";
import { activeActor } from "../repositories/notification.repository.js";
import { projectVisibilityWhere } from "../repositories/selects.js";
import { exchange, parseCredentials, providerSchema, ProviderError, seal, syncTask, unseal } from "./providers.js";

export async function enqueueTask(tx: Prisma.TransactionClient, task: { orgId: string; projectId: string | null; id: string }, event: string, except?: string) {
  if (!task.projectId) return;
  const rows = await tx.integrationConnection.findMany({ where: { orgId: task.orgId, projectId: task.projectId, enabled: true, id: { not: except } }, select: { id: true } });
  for (const row of rows) {
    const pending = { event, status: "PENDING", readyAt: new Date(), attempts: 0, error: null };
    await tx.integrationJob.upsert({ where: { connectionId_taskId: { connectionId: row.id, taskId: task.id } }, create: { connectionId: row.id, taskId: task.id, ...pending }, update: { ...pending, revision: { increment: 1 } } });
  }
}

export async function processIntegrations(request: typeof fetch = fetch) {
  const pending = await prisma.integrationJob.findMany({ where: { status: "PENDING", readyAt: { lte: new Date() }, connection: { enabled: true } }, select: { connectionId: true, taskId: true }, orderBy: { readyAt: "asc" }, take: 15 });
  for (const item of pending) {
    await prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "IntegrationConnection" WHERE id = ${item.connectionId} FOR NO KEY UPDATE SKIP LOCKED`;
      if (!locked.length) return;
      const job = await tx.integrationJob.findUnique({ where: { connectionId_taskId: item }, include: { connection: true } });
      if (!job || job.status !== "PENDING" || job.readyAt > new Date() || !job.connection.enabled) return;
      const c = job.connection;
      const actor = await activeActor(tx, c.orgId, c.ownerId);
      const allowed = actor && hasPermission(actor, "roles:manage") && hasPermission(actor, "tasks:read") && hasPermission(actor, "projects:read") && await tx.project.findFirst({ where: { ...projectVisibilityWhere(visibilityScope(actor)), id: c.projectId, archived: false }, select: { id: true } });
      const where = { ...item, revision: job.revision };
      try {
        if (!allowed) throw new ProviderError("Connection owner no longer has access to the active project", 403);
        const provider = providerSchema.parse(c.provider);
        let credentials = parseCredentials(unseal(c.credentials, c.id));
        if (credentials.expires && credentials.expires <= Date.now() + 30000 && provider !== "slack") {
          if (!credentials.refresh) throw new ProviderError("Provider authorization expired. Reconnect the integration.", 401);
          const refreshed = await exchange(provider, { refresh: credentials.refresh }, request);
          credentials = { ...credentials, ...refreshed, refresh: refreshed.refresh ?? credentials.refresh };
          await tx.integrationConnection.update({ where: { id: c.id }, data: { credentials: seal(JSON.stringify(credentials), c.id) } });
        }
        const task = await tx.task.findFirst({ where: { id: job.taskId, projectId: c.projectId, orgId: c.orgId }, select: { id: true, title: true, status: true, dueDate: true } });
        const externalId = await syncTask({ provider, destination: c.destination, credentials, externalId: job.externalId, task, taskId: job.taskId, connectionId: c.id, revision: job.revision, includeTitle: c.includeTitle }, request);
        // Preserve a remote mapping even if the task changed while the request was in flight.
        await tx.integrationJob.updateMany({ where: item, data: { externalId } });
        await tx.integrationJob.updateMany({ where, data: { status: "SYNCED", error: null, attempts: { increment: 1 } } });
      } catch (error) {
        const retry = error instanceof ProviderError && error.status === 429 && job.attempts < 4;
        const message = error instanceof ProviderError ? error.message : "Delivery failed or timed out. Check the provider before retrying.";
        await tx.integrationJob.updateMany({ where, data: { status: retry ? "PENDING" : "FAILED", error: message, attempts: { increment: 1 }, ...(retry ? { readyAt: new Date(Date.now() + 60000 * 2 ** job.attempts) } : {}) } });
      }
    }, { timeout: 45000 });
  }
}
