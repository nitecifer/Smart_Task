// REPOSITORY LAYER — the ONLY place that talks to the database for users.
// Its single job (SOLID: Single Responsibility) is reading/writing user rows.
// No business rules here (no password checks, no "is email taken" decisions).
import { Prisma, type PrismaClient } from "@prisma/client";
import type { IUserRepository, UserActivityStats } from "../interfaces/IUserRepository.js";
import type { CreateUserData, User } from "../types/user.types.js";
import { ConflictError, UnauthorizedError } from "../utils/AppError.js";
import { effectivePermissions } from "../policies/permissions.js";
import { projectVisibilityWhere, taskVisibilityWhere } from "./selects.js";
import type { VisibilityScope } from "../types/project.types.js";

export class PrismaUserRepository implements IUserRepository {
  // The Prisma client is passed in (injected), not imported directly.
  // That makes it easy to give it a different database in tests.
  constructor(private readonly db: PrismaClient) {}

  findById(id: string): Promise<User | null> {
    return this.db.user.findUnique({ where: { id } });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.db.user.findUnique({ where: { email } });
  }

  async create(data: CreateUserData): Promise<User> {
    try {
      return await this.db.user.create({ data });
    } catch (err) {
      // P2002 = unique constraint failed (email already in the table).
      // We translate the Prisma-specific error into our own error,
      // so layers above never need to know Prisma exists.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictError("An account with this email already exists");
      }
      throw err;
    }
  }



  updateStatus(id: string, isActive: boolean): Promise<User> {
    return this.db.user.update({ where: { id }, data: { isActive } });
  }

  async updatePassword(id: string, passwordHash: string, expectedVersion?: number): Promise<User> {
    try {
      return await this.db.user.update({ where: { id, securityVersion: expectedVersion }, data: { passwordHash, passwordChangedAt: new Date(), securityVersion: { increment: 1 } } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") throw new UnauthorizedError("Sign in again to continue.");
      throw error;
    }
  }

  updateName(id: string, name: string): Promise<User> {
    return this.db.user.update({ where: { id }, data: { name } });
  }

  async activityStats(id: string): Promise<UserActivityStats> {
    const memberships = await this.db.orgMembership.findMany({ where: { userId: id, deactivatedAt: null }, include: { customRole: true } });
    const scopes = memberships.map(member => ({
      scope: { kind: member.role === "ADMIN" ? "all" : "user", orgId: member.orgId, userId: id } as VisibilityScope,
      permissions: effectivePermissions(member.role, member.customRole?.permissions),
    }));
    const projects: Prisma.ProjectWhereInput = { OR: scopes.filter(s => s.permissions.includes("projects:read")).map(s => projectVisibilityWhere(s.scope)) };
    const tasks: Prisma.TaskWhereInput = { OR: scopes.filter(s => s.permissions.includes("tasks:read")).map(s => taskVisibilityWhere(s.scope)) };
    const [projectsOwned, projectsJoined, tasksCreated, assignedOpen, assignedCompleted] = await Promise.all([
      this.db.project.count({ where: { AND: [projects, { ownerId: id, archived: false }] } }),
      this.db.projectMember.count({ where: { userId: id, project: { AND: [projects, { archived: false }] } } }),
      this.db.task.count({ where: { AND: [tasks, { userId: id }] } }),
      this.db.task.count({ where: { AND: [tasks, { assigneeId: id, status: { not: "COMPLETED" } }] } }),
      this.db.task.count({ where: { AND: [tasks, { assigneeId: id, status: "COMPLETED" }] } }),
    ]);
    return { projectsOwned, projectsJoined, tasksCreated, assignedOpen, assignedCompleted };
  }
}
