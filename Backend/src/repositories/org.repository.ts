// REPOSITORY LAYER — organizations, memberships and invites.
import type { Prisma, PrismaClient } from "@prisma/client";
import { ROLES } from "../types/user.types.js";
import type { InviteRecord, IOrgRepository, MemberStatus, OrgMemberRecord, OrgSummary } from "../interfaces/IOrgRepository.js";
import type { Role } from "../types/user.types.js";
import { userSummarySelect } from "./selects.js";

const inviteInclude = {
  invitedBy: { select: userSummarySelect },
  org: { select: { id: true, name: true } },
} satisfies Prisma.OrgInviteInclude;

export class PrismaOrgRepository implements IOrgRepository {
  constructor(private readonly db: PrismaClient) {}

  async listForUser(userId: string): Promise<OrgSummary[]> {
    const rows = await this.db.orgMembership.findMany({
      where: { userId },
      include: { org: { include: { _count: { select: { memberships: true } } } } },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((m) => ({
      id: m.org.id,
      name: m.org.name,
      role: m.role,
      active: m.deactivatedAt === null,
      memberCount: m.org._count.memberships,
      createdAt: m.org.createdAt,
    }));
  }

  async create(name: string, creatorId: string): Promise<OrgSummary> {
    const org = await this.db.organization.create({
      data: { name, memberships: { create: { userId: creatorId, role: "ADMIN" } } },
    });
    return { id: org.id, name: org.name, role: "ADMIN", active: true, memberCount: 1, createdAt: org.createdAt };
  }

  findById(orgId: string) {
    return this.db.organization.findUnique({ where: { id: orgId }, select: { id: true, name: true, createdAt: true } });
  }

  async rename(orgId: string, name: string): Promise<void> {
    await this.db.organization.update({ where: { id: orgId }, data: { name } });
  }

  async findMembership(orgId: string, userId: string) {
    const m = await this.db.orgMembership.findUnique({
      where: { orgId_userId: { orgId, userId } },
      select: { role: true, deactivatedAt: true },
    });
    return m ? { role: m.role, active: m.deactivatedAt === null } : null;
  }

  async members(
    orgId: string,
    { q, role, status, page, pageSize }: { q?: string; role?: Role[]; status?: MemberStatus; page: number; pageSize: number },
  ): Promise<{ members: OrgMemberRecord[]; total: number }> {
    const where: Prisma.OrgMembershipWhereInput = {
      orgId,
      ...(role?.length ? { role: { in: role } } : {}),
      ...(status === "active" ? { deactivatedAt: null } : status === "deactivated" ? { deactivatedAt: { not: null } } : {}),
      ...(q
        ? { user: { OR: [{ name: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } }
        : {}),
    };
    // The page and the total come from the same filter, in one round trip.
    const [rows, total] = await this.db.$transaction([
      this.db.orgMembership.findMany({
        where,
        include: { user: { select: userSummarySelect } },
        orderBy: [{ role: "asc" }, { createdAt: "asc" }, { id: "asc" }], // Admins first (enum order); id keeps pages stable
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.orgMembership.count({ where }),
    ]);
    return {
      members: rows.map((m) => ({ user: m.user, role: m.role, active: m.deactivatedAt === null, joinedAt: m.createdAt })),
      total,
    };
  }

  async roleCounts(orgId: string): Promise<Record<Role, number>> {
    const groups = await this.db.orgMembership.groupBy({ by: ["role"], where: { orgId }, _count: { _all: true } });
    const counts = Object.fromEntries(ROLES.map((r) => [r, 0])) as Record<Role, number>;
    for (const g of groups) counts[g.role] = g._count._all;
    return counts;
  }

  async activeMemberIds(orgId: string, userIds: string[]): Promise<string[]> {
    const rows = await this.db.orgMembership.findMany({
      where: { orgId, userId: { in: userIds }, deactivatedAt: null, user: { isActive: true } },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  countAdmins(orgId: string): Promise<number> {
    return this.db.orgMembership.count({ where: { orgId, role: "ADMIN", deactivatedAt: null } });
  }

  async setDeactivated(orgId: string, userId: string, deactivated: boolean): Promise<void> {
    await this.db.orgMembership.update({
      where: { orgId_userId: { orgId, userId } },
      data: { deactivatedAt: deactivated ? new Date() : null },
    });
  }

  async setRole(orgId: string, userId: string, role: Role): Promise<void> {
    await this.db.orgMembership.update({ where: { orgId_userId: { orgId, userId } }, data: { role } });
  }

  async removeMember(orgId: string, userId: string): Promise<void> {
    // All or nothing, so nobody is left half-removed.
    await this.db.$transaction([
      this.db.projectMember.deleteMany({ where: { userId, project: { orgId } } }),
      this.db.task.updateMany({ where: { orgId, assigneeId: userId }, data: { assigneeId: null } }),
      this.db.orgMembership.delete({ where: { orgId_userId: { orgId, userId } } }),
    ]);
  }

  listInvites(orgId: string): Promise<InviteRecord[]> {
    return this.db.orgInvite.findMany({ where: { orgId }, include: inviteInclude, orderBy: { createdAt: "desc" } });
  }

  findInvite(id: string): Promise<InviteRecord | null> {
    return this.db.orgInvite.findUnique({ where: { id }, include: inviteInclude });
  }

  upsertInvite({ orgId, email, role, invitedById }: { orgId: string; email: string; role: Role; invitedById: string }) {
    return this.db.orgInvite.upsert({
      where: { orgId_email: { orgId, email } },
      create: { orgId, email, role, invitedById },
      update: { role, invitedById, createdAt: new Date() },
      include: inviteInclude,
    });
  }

  async deleteInvite(id: string): Promise<void> {
    await this.db.orgInvite.deleteMany({ where: { id } });
  }

  invitesForEmail(email: string): Promise<InviteRecord[]> {
    return this.db.orgInvite.findMany({ where: { email }, include: inviteInclude, orderBy: { createdAt: "desc" } });
  }

  async acceptInvite(invite: InviteRecord, userId: string): Promise<void> {
    await this.db.$transaction([
      this.db.orgMembership.upsert({
        where: { orgId_userId: { orgId: invite.orgId, userId } },
        create: { orgId: invite.orgId, userId, role: invite.role },
        update: {}, // already a member: keep their current role
      }),
      this.db.orgInvite.deleteMany({ where: { id: invite.id } }),
    ]);
  }
}
