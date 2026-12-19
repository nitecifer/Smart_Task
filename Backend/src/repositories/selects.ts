// Shared Prisma "select" shapes and filters, so every repository loads related
// users the same way, never pulls a password hash by accident, and never
// leaks data from another organization.
import type { Prisma } from "@prisma/client";
import type { ProjectPerson, VisibilityScope } from "../types/project.types.js";
import type { Role } from "../types/user.types.js";
import { effectivePermissions } from "../policies/permissions.js";

export const userSummarySelect = {
  id: true,
  name: true,
  email: true,
} satisfies Prisma.UserSelect;

// A person plus their org memberships, so we can show their role in the
// project's organization (roles are per org).
export const personSelect = {
  ...userSummarySelect,
  isActive: true,
  orgMemberships: { select: { orgId: true, role: true, deactivatedAt: true, customRole: { select: { permissions: true } } } },
} satisfies Prisma.UserSelect;

type PersonRow = Prisma.UserGetPayload<{ select: typeof personSelect }>;

// Someone no longer in the org keeps showing, but as read-only and inactive.
export function toPerson(row: PersonRow, orgId: string): ProjectPerson {
  const m = row.orgMemberships.find((x) => x.orgId === orgId);
  const role: Role = m?.role ?? "VIEWER";
  return { id: row.id, name: row.name, email: row.email, role, active: row.isActive && !!m && m.deactivatedAt === null, permissions: m ? effectivePermissions(role, m.customRole?.permissions) : [] };
}

// Projects in this org that the user owns or has been added to (Admins: all of them).
export function projectVisibilityWhere(scope: VisibilityScope): Prisma.ProjectWhereInput {
  return {
    orgId: scope.orgId,
    OR: [...(scope.kind === "all" ? [{ isPrivate: false }] : []), { ownerId: scope.userId }, { members: { some: { userId: scope.userId } } }],
  };
}

// Personal tasks the user created or is assigned to, plus tasks in projects
// they can currently see. Project access must be checked even for a task's
// creator, because a removed member may still be recorded as its creator.
export function taskVisibilityWhere(scope: VisibilityScope): Prisma.TaskWhereInput {
  return {
    orgId: scope.orgId,
    OR: [
      { projectId: null, OR: [{ userId: scope.userId }, { assigneeId: scope.userId }] },
      { project: projectVisibilityWhere(scope) },
    ],
  };
}
