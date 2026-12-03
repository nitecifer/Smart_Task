// SERVICE LAYER — "forgot password" and "set a new password".
//
// How a reset works:
//   1. The user asks for a link. We make a long random token, email it to
//      them inside a link, and store only its SHA-256 hash with an expiry.
//   2. They open the link and choose a new password. We hash the token from
//      the link, find the matching row, check it's unused and unexpired,
//      save the new password and mark the link used.
//   3. Saving the password records passwordChangedAt, so requireAuth rejects
//      every login token issued before the reset (signed out everywhere).
import { createHash, randomBytes } from "node:crypto";
import { resetEmail } from "../emails/templates.js";
import type { IEmailService } from "../interfaces/IEmailService.js";
import type { IPasswordHasher } from "../interfaces/IPasswordHasher.js";
import type { IPasswordResetRepository } from "../interfaces/IPasswordResetRepository.js";
import type { IUserRepository } from "../interfaces/IUserRepository.js";
import { BadRequestError } from "../utils/AppError.js";

const LINK_LIFETIME_MINUTES = 30;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export class PasswordResetService {
  constructor(
    private readonly users: IUserRepository,
    private readonly resets: IPasswordResetRepository,
    private readonly hasher: IPasswordHasher,
    private readonly email: IEmailService,
    private readonly clientUrl: string,
  ) {}

  // Always finishes the same way, whether or not the email has an account,
  // so this form can't be used to discover who is registered.
  async requestReset(email: string): Promise<void> {
    const user = await this.users.findByEmail(email);
    if (!user || !user.isActive) return;

    const token = randomBytes(32).toString("base64url"); // 256 bits: can't be guessed
    await this.resets.deleteUnusedForUser(user.id); // only the newest link works
    await this.resets.create({
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + LINK_LIFETIME_MINUTES * 60 * 1000),
    });

    const link = `${this.clientUrl}/reset-password?token=${encodeURIComponent(token)}`;
    // The answer to the requester is the same either way (so it can't reveal
    // who has an account); a failed send is logged for whoever runs the server.
    try {
      await this.email.send({ to: user.email, ...resetEmail({ name: user.name, resetUrl: link, minutes: LINK_LIFETIME_MINUTES }) });
    } catch (err) {
      console.error(`Password reset email to ${user.email} failed:`, err instanceof Error ? err.message : err);
    }
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const invalid = new BadRequestError("This reset link is invalid or has expired. Ask for a new one.");

    const record = await this.resets.findByTokenHash(hashToken(token));
    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) throw invalid;

    const user = await this.users.findById(record.userId);
    if (!user || !user.isActive) throw invalid;

    // Claim the link first: if two requests race, only one gets past here.
    if (!(await this.resets.markUsed(record.id))) throw invalid;

    await this.users.updatePassword(user.id, await this.hasher.hash(newPassword));
    await this.resets.deleteUnusedForUser(user.id);
  }
}
