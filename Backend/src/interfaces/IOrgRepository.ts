// CONTRACT for "something that stores organizations, who is in them, and invites".
import type { Role, UserSummary } from "../types/user.types.js";
import type { Permission } from "../policies/permissions.js";

export interface OrgSummary {
  id: string;
  name: string;
  role: Role; // the asking user's role in this org
  active: boolean; // false = an Admin turned off this user's access here
  memberCount: number;
  createdAt: Date;
  permissions?: Permission[];
  customRoleName?: string | null;
}

export interface OrgMemberRecord {
  user: UserSummary;
  role: Role;
  active: boolean;
  joinedAt: Date;
  customRoleId?: string | null;
  customRoleName?: string | null;
  lastLoginAt?: Date | null;
}

export type MemberStatus = "active" | "deactivated";

export interface InviteRecord {
  id: string;
  orgId: string;
  email: string;
  role: Role;
  createdAt: Date;
  invitedBy: UserSummary;
  org: { id: string; name: string };
}

export interface IOrgRepository {
  listForUser(userId: string): Promise<OrgSummary[]>;
  /** Creates the org and makes the creator its Admin. */
  create(name: string, creatorId: string): Promise<OrgSummary>;
  findById(orgId: string): Promise<{ id: string; name: string; createdAt: Date } | null>;
  rename(orgId: string, name: string, adminId: string): Promise<void>;

  findMembership(orgId: string, userId: string): Promise<{ role: Role; active: boolean; permissions: Permission[]; customRoleId: string | null } | null>;
  /** One page of members (Admins first), optionally filtered by name/email and by one or more roles. */
  members(
    orgId: string,
    opts: { q?: string; role?: Role[]; status?: MemberStatus; page: number; pageSize: number },
  ): Promise<{ members: OrgMemberRecord[]; total: number }>;
  /** How many people have each role, across the whole org. */
  roleCounts(orgId: string): Promise<Record<Role, number>>;
  /** Which of these people are active members of the org. */
  activeMemberIds(orgId: string, userIds: string[]): Promise<string[]>;
  /** Active Admins only (a deactivated Admin can't manage anything). */
  countAdmins(orgId: string): Promise<number>;
  /** Turns a member's access to this org off (true) or back on (false). */
  setDeactivated(orgId: string, userId: string, deactivated: boolean, adminId: string): Promise<void>;
  setRole(orgId: string, userId: string, role: Role, adminId: string): Promise<void>;
  /** Removes them from the org, from its projects, and unassigns their tasks there. */
  removeMember(orgId: string, userId: string, adminId?: string): Promise<void>;

  listInvites(orgId: string): Promise<InviteRecord[]>;
  findInvite(id: string): Promise<InviteRecord | null>;
  /** Creates the invite, or updates the role of an existing one for the same email. */
  upsertInvite(data: { orgId: string; email: string; role: Role; invitedById: string }): Promise<InviteRecord>;
  deleteInvite(id: string): Promise<void>;
  invitesForEmail(email: string): Promise<InviteRecord[]>;
  /** Joins the org with the invite's role (if not already in it) and deletes the invite. */
  acceptInvite(invite: InviteRecord, userId: string): Promise<void>;
}
