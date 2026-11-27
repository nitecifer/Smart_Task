// REPOSITORY LAYER — reads and writes password reset links.
import type { PrismaClient } from "@prisma/client";
import type { IPasswordResetRepository, PasswordResetRecord } from "../interfaces/IPasswordResetRepository.js";

export class PrismaPasswordResetRepository implements IPasswordResetRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void> {
    await this.db.passwordResetToken.create({ data });
  }

  findByTokenHash(tokenHash: string): Promise<PasswordResetRecord | null> {
    return this.db.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });
  }

  async markUsed(id: string): Promise<boolean> {
    // Only succeeds if it wasn't used yet, so two clicks at once can't both reset.
    const { count } = await this.db.passwordResetToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1;
  }

  async deleteUnusedForUser(userId: string): Promise<void> {
    await this.db.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });
  }
}
