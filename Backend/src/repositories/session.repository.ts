import { createHash } from "node:crypto";
import { prisma } from "../lib/prisma.js";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
export async function isRevoked(token: string) {
  return !!(await prisma.revokedSession.findUnique({ where: { tokenHash: hash(token) } }));
}
export async function revokeSession(token: string, expiresAt: number) {
  if (expiresAt * 1000 <= Date.now()) return;
  await prisma.$transaction([
    prisma.revokedSession.deleteMany({ where: { expiresAt: { lt: new Date() } } }),
    prisma.revokedSession.upsert({ where: { tokenHash: hash(token) }, update: {}, create: { tokenHash: hash(token), expiresAt: new Date(expiresAt * 1000) } }),
  ]);
}
