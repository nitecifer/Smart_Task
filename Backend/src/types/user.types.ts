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
  role: Role;
  isActive: boolean;
  passwordChangedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// A user that is safe to send to the browser (NO password hash).
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
  createdAt: Date;
}

// The short version of a user shown next to projects, tasks and comments.
export interface UserSummary {
  id: string;
  name: string;
  email: string;
  role: Role;
}

// Who is making the request. requireAuth loads this fresh from the database
// on every request, so a role change or deactivation applies immediately.
export interface Actor {
  id: string;
  role: Role;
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
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}
