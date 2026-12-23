// Plain TypeScript shapes for a user. Every layer uses these,
// so nothing outside the repository needs to know about Prisma.

// The four roles from section 4.8 of the PRD.
export const ROLES = ["ADMIN", "TEAM_LEAD", "MEMBER", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];

// A user exactly as stored in the database (includes the password hash).
export interface User {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
  passwordChangedAt: Date | null;
  securityVersion: number;
  twoFactorEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// A user that is safe to send to the browser (NO password hash).
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  createdAt: Date;
}

// The short version of a user shown next to projects, tasks and comments.
export interface UserSummary {
  id: string;
  name: string;
  email: string;
}

// Who is making the request, and in which organization.
// requireOrg builds it fresh on every request from the person's membership,
// so `role` is their role IN THIS ORG and a change applies immediately.
export interface Actor {
  id: string;
  role: Role;
  orgId: string;
  permissions?: import("../policies/permissions.js").Permission[];
}

// The data needed to create a user in the database.
export interface CreateUserData {
  name: string;
  email: string;
  passwordHash: string;
}

// Removes private fields before a user leaves the backend.
export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}
