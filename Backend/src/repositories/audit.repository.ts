import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import type { Actor } from "../types/user.types.js";

export function auditData(actor: Actor, event: string, target: string | null = null, details?: Prisma.InputJsonValue) {
  return { orgId: actor.orgId, actorId: actor.id, event, target, details };
}

export async function recordAudit(actor: Actor, event: string, target: string | null = null, details?: Prisma.InputJsonValue) {
  await prisma.auditLog.create({ data: auditData(actor, event, target, details) });
}

// Login is account-wide. Only active organizations receive an entry, so
// an organization administrator cannot inspect another organization's logs.
export async function recordLogin(tx: Prisma.TransactionClient, userId: string, timestamp: Date) {
  await tx.user.update({ where: { id: userId }, data: { lastLoginAt: timestamp } });
  const memberships = await tx.orgMembership.findMany({ where: { userId, deactivatedAt: null }, select: { orgId: true } });
  if (memberships.length) await tx.auditLog.createMany({
    data: memberships.map(m => ({ orgId: m.orgId, actorId: userId, event: "LOGIN", target: userId, createdAt: timestamp })),
  });
}
