// CONTRACT for "something that can store and load users".
// The service depends on THIS interface, not on Prisma. So if you ever switch
// to MongoDB, or use a fake in-memory version in tests, the service doesn't change.
// (SOLID: Dependency Inversion + Liskov Substitution)
import type { CreateUserData, User } from "../types/user.types.js";

// Numbers for the "My account" page.
export interface UserActivityStats {
  projectsOwned: number;
  projectsJoined: number;
  tasksCreated: number;
  assignedOpen: number;
  assignedCompleted: number;
}

export interface IUserRepository {
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  create(data: CreateUserData): Promise<User>;
  /** Account-wide on/off switch (blocks sign-in everywhere). Not exposed to org
   *  Admins on purpose; see OrgService.updateStatus for per-org deactivation. */
  updateStatus(id: string, isActive: boolean): Promise<User>;
  /** Saves a new password hash and records when it changed (ends older sessions). */
  updatePassword(id: string, passwordHash: string, expectedVersion?: number): Promise<User>;
  updateName(id: string, name: string): Promise<User>;
  activityStats(id: string): Promise<UserActivityStats>;
}
