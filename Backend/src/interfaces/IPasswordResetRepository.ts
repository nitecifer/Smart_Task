// CONTRACT for "something that stores password reset links".
export interface PasswordResetRecord {
  id: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
}

export interface IPasswordResetRepository {
  create(data: { userId: string; tokenHash: string; expiresAt: Date }): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<PasswordResetRecord | null>;
  /** Marks this link used, so it can't be used again. Returns false if it already was. */
  markUsed(id: string): Promise<boolean>;
  /** Removes every other unused link for the user (only the newest one should work). */
  deleteUnusedForUser(userId: string): Promise<void>;
}
