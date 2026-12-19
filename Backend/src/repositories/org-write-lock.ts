import type { Prisma } from "@prisma/client";
import { ForbiddenError, BadRequestError, NotFoundError } from "../utils/AppError.js";

// Serialize membership changes for one organization, including last-admin
// checks. Recheck the acting admin after obtaining the lock.
export async function lockOrg(tx: Prisma.TransactionClient, orgId: string, adminId?: string) {
  await tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${orgId} FOR UPDATE`;
  if (adminId) {
    const member = await tx.orgMembership.findFirst({ where: { orgId, userId: adminId, role: "ADMIN", customRoleId: null, deactivatedAt: null, user: { isActive: true } } });
    if (!member) throw new ForbiddenError("Your administrator access has changed");
  }
}

export async function protectLastAdmin(tx: Prisma.TransactionClient, orgId: string, userId: string) {
  const member = await tx.orgMembership.findUnique({ where: { orgId_userId: { orgId, userId } }, include: { user: { select: { isActive: true } } } });
  if (!member) throw new NotFoundError("That person isn't in this organization");
  if (member.role === "ADMIN" && !member.deactivatedAt && member.user.isActive) {
    const admins = await tx.orgMembership.count({ where: { orgId, role: "ADMIN", deactivatedAt: null, user: { isActive: true } } });
    if (admins <= 1) throw new BadRequestError("Keep at least one active organization administrator");
  }
  return member;
}
