// REPOSITORY LAYER — the ONLY place that talks to the database for users.
// Its single job (SOLID: Single Responsibility) is reading/writing user rows.
// No business rules here (no password checks, no "is email taken" decisions).
import { Prisma, type PrismaClient } from "@prisma/client";
import type { IUserRepository, UserActivityStats } from "../interfaces/IUserRepository.js";
import type { CreateUserData, Role, User } from "../types/user.types.js";
import { ConflictError } from "../utils/AppError.js";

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

  list(q?: string): Promise<User[]> {
    const where: Prisma.UserWhereInput = q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
          ],
        }
      : {};
    return this.db.user.findMany({ where, orderBy: { createdAt: "desc" }, take: 200 });
  }

  updateRole(id: string, role: Role): Promise<User> {
    return this.db.user.update({ where: { id }, data: { role } });
  }

  updateStatus(id: string, isActive: boolean): Promise<User> {
    return this.db.user.update({ where: { id }, data: { isActive } });
  }

  updatePassword(id: string, passwordHash: string): Promise<User> {
    return this.db.user.update({ where: { id }, data: { passwordHash, passwordChangedAt: new Date() } });
  }

  updateName(id: string, name: string): Promise<User> {
    return this.db.user.update({ where: { id }, data: { name } });
  }

  async activityStats(id: string): Promise<UserActivityStats> {
    const [projectsOwned, projectsJoined, tasksCreated, assignedOpen, assignedCompleted] = await Promise.all([
      this.db.project.count({ where: { ownerId: id, archived: false } }),
      this.db.projectMember.count({ where: { userId: id, project: { archived: false } } }),
      this.db.task.count({ where: { userId: id } }),
      this.db.task.count({ where: { assigneeId: id, status: { not: "COMPLETED" } } }),
      this.db.task.count({ where: { assigneeId: id, status: "COMPLETED" } }),
    ]);
    return { projectsOwned, projectsJoined, tasksCreated, assignedOpen, assignedCompleted };
  }
}
