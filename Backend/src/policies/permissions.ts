import type { Role, Actor } from "../types/user.types.js";

export const PERMISSION_GROUPS = {
  Users: ["users:read", "users:create", "users:update", "users:delete", "roles:manage", "teams:manage"],
  Projects: ["projects:create", "projects:read", "projects:update", "projects:delete", "projects:archive"],
  Tasks: ["tasks:create", "tasks:read", "tasks:update", "tasks:delete", "tasks:assign", "tasks:checklist", "tasks:attach", "comments:write"],
  Reporting: ["reports:view", "audit:read"],
} as const;
export type Permission = typeof PERMISSION_GROUPS[keyof typeof PERMISSION_GROUPS][number];
export const PERMISSIONS = Object.values(PERMISSION_GROUPS).flat() as Permission[];
const personal = ["projects:create", "projects:read", "projects:update", "projects:delete", "projects:archive", "tasks:create", "tasks:read", "tasks:update", "tasks:delete", "tasks:checklist", "reports:view"] as const;
export const SYSTEM_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: PERMISSIONS,
  TEAM_LEAD: [...personal, "users:read", "teams:manage", "tasks:assign", "comments:write", "tasks:attach"],
  MEMBER: [...personal, "users:read", "comments:write", "tasks:attach"],
  VIEWER: personal,
};

export function effectivePermissions(role: Role, custom?: readonly string[] | null): Permission[] {
  const allowed = SYSTEM_PERMISSIONS[role];
  return custom == null ? [...allowed] : allowed.filter(p => custom.includes(p));
}

export function hasPermission(actor: Actor, permission: Permission): boolean {
  return effectivePermissions(actor.role, actor.permissions).includes(permission);
}
