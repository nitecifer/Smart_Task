import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Prisma, PrismaClient, UserTwoFactor } from "@prisma/client";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import type { IPasswordHasher } from "../interfaces/IPasswordHasher.js";
import type { User } from "../types/user.types.js";
import { AppError, BadRequestError, ConflictError, UnauthorizedError } from "../utils/AppError.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const nonce = () => randomBytes(32).toString("base64url");
const factor = (key: string, label = "account") => new TOTP({ issuer: "Smart Task", label, secret: Secret.fromBase32(key), digits: 6, period: 30 });
const resetAttempts = { failures: 0, failureWindowEnds: null };
const clearChallenge = { challengeHash: null, challengeExpiresAt: null, challengeVersion: null };
const clearSetup = { setupHash: null, setupExpiresAt: null, setupVersion: null };

async function auditChange(tx: Prisma.TransactionClient, userId: string, event: string) {
  const memberships = await tx.orgMembership.findMany({ where: { userId, deactivatedAt: null }, select: { orgId: true } });
  if (memberships.length) await tx.auditLog.createMany({ data: memberships.map(({ orgId }) => ({ orgId, actorId: userId, target: userId, event })) });
}

function recoveryCodes() {
  const codes = Array.from({ length: 10 }, () => randomBytes(16).toString("hex").toUpperCase());
  return { codes: codes.map(code => code.match(/.{8}/g)!.join("-")), recoveryHashes: codes.map(digest) };
}

export class TwoFactorService {
  constructor(private readonly db: PrismaClient, private readonly passwords: IPasswordHasher) {}

  private key() {
    const value = Buffer.from(process.env.MFA_ENCRYPTION_KEY ?? "", "base64");
    return value.length === 32 ? value : null;
  }

  private encrypt(userId: string, secret: string) {
    const key = this.key();
    if (!key) throw new AppError(503, "Authenticator setup is temporarily unavailable.");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(`smart-task:2fa:${userId}`));
    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString("base64url")).join(".");
  }

  private counter(row: UserTwoFactor, code: string, timestamp: number) {
    if (!/^\d{6}$/.test(code)) return null;
    const key = this.key();
    if (!key) throw new AppError(503, "Authenticator verification is temporarily unavailable. You can use a recovery code.");
    const [iv, tag, encrypted] = row.secret.split(".").map(part => Buffer.from(part, "base64url"));
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(`smart-task:2fa:${row.userId}`));
    decipher.setAuthTag(tag);
    const totp = factor(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"));
    const delta = totp.validate({ token: code, timestamp, window: 1, afterCounter: row.lastCounter });
    return delta === null ? null : totp.counter({ timestamp }) + delta;
  }

  private async lockUser(tx: Prisma.TransactionClient, userId: string, version?: number) {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user?.isActive || (version !== undefined && version !== user.securityVersion)) throw new UnauthorizedError("Sign in again to continue.");
    return user;
  }

  async status(userId: string) {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { twoFactorEnabled: true, twoFactor: { select: { recoveryHashes: true } } } });
    return { enabled: user.twoFactorEnabled, configured: !!this.key(), recoveryCount: user.twoFactorEnabled ? user.twoFactor?.recoveryHashes.length ?? 0 : 0 };
  }

  private async checkPassword(userId: string, version: number, password: string) {
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (!user?.isActive || user.securityVersion !== version) throw new UnauthorizedError("Sign in again to continue.");
    if (!await this.passwords.compare(password, user.passwordHash)) throw new BadRequestError("Your current password is incorrect.");
    return user;
  }

  async start(userId: string, version: number, password: string) {
    const user = await this.checkPassword(userId, version, password);
    const key = new Secret({ size: 20 }).base32;
    const qr = await QRCode.toDataURL(factor(key, user.email).toString(), { width: 208, margin: 2 });
    const setup = nonce();
    const secret = this.encrypt(userId, key);
    await this.db.$transaction(async tx => {
      if ((await this.lockUser(tx, userId, version)).twoFactorEnabled) throw new ConflictError("Two-factor authentication is already enabled.");
      const pending = { secret, setupHash: digest(setup), setupExpiresAt: new Date(Date.now() + 600_000), setupVersion: version };
      await tx.userTwoFactor.upsert({ where: { userId }, create: { userId, ...pending }, update: pending });
    });
    return { key, qr, setup };
  }

  async challenge(user: User) {
    const challenge = nonce();
    await this.db.$transaction(async tx => {
      if (!(await this.lockUser(tx, user.id, user.securityVersion)).twoFactorEnabled) throw new UnauthorizedError("Sign in again to continue.");
      await tx.userTwoFactor.update({ where: { userId: user.id }, data: { challengeHash: digest(challenge), challengeExpiresAt: new Date(Date.now() + 300_000), challengeVersion: user.securityVersion } });
    });
    return challenge;
  }

  private async verify(tx: Prisma.TransactionClient, row: UserTwoFactor, code: string, allowRecovery: boolean) {
    const now = Date.now();
    const windowActive = !!row.failureWindowEnds && row.failureWindowEnds.getTime() > now;
    if (windowActive && row.failures >= 5) throw new AppError(429, "Too many verification attempts. Try again in a few minutes.");
    const counter = this.counter(row, code, now);
    const normalized = code.replace(/[\s-]/g, "").toUpperCase();
    const hash = allowRecovery && /^[A-F0-9]{32}$/.test(normalized) ? digest(normalized) : null;
    if (counter !== null || (hash && row.recoveryHashes.includes(hash))) {
      await tx.userTwoFactor.update({ where: { userId: row.userId }, data: {
        ...resetAttempts,
        ...(counter !== null ? { lastCounter: counter } : { recoveryHashes: row.recoveryHashes.filter(value => value !== hash) }),
      } });
      return true;
    }
    await tx.userTwoFactor.update({ where: { userId: row.userId }, data: {
      failures: (windowActive ? row.failures : 0) + 1,
      failureWindowEnds: windowActive ? row.failureWindowEnds : new Date(now + 300_000),
    } });
    return false;
  }

  async complete(challenge: string, code: string) {
    const hash = digest(challenge);
    const candidate = await this.db.userTwoFactor.findUnique({ where: { challengeHash: hash }, select: { userId: true } });
    const expired = () => new AppError(410, "Verification expired. Sign in again.");
    if (!candidate) throw expired();
    const user = await this.db.$transaction(async tx => {
      const user = await this.lockUser(tx, candidate.userId);
      const row = await tx.userTwoFactor.findUnique({ where: { userId: user.id } });
      if (!user.twoFactorEnabled || row?.challengeHash !== hash || row.challengeVersion !== user.securityVersion || !row.challengeExpiresAt || row.challengeExpiresAt.getTime() <= Date.now()) throw expired();
      if (!await this.verify(tx, row, code, true)) return null;
      await tx.userTwoFactor.update({ where: { userId: user.id }, data: clearChallenge });
      return user;
    });
    if (!user) throw new BadRequestError("Invalid or already used verification code.");
    return user;
  }

  async finish(userId: string, version: number, setup: string, code: string) {
    const result = await this.db.$transaction(async tx => {
      const user = await this.lockUser(tx, userId, version);
      const row = await tx.userTwoFactor.findUnique({ where: { userId } });
      if (user.twoFactorEnabled || row?.setupHash !== digest(setup) || row.setupVersion !== version || !row.setupExpiresAt || row.setupExpiresAt.getTime() <= Date.now()) throw new ConflictError("Setup expired. Start setup again.");
      if (!await this.verify(tx, row, code, false)) return null;
      const { codes, recoveryHashes } = recoveryCodes();
      await tx.userTwoFactor.update({ where: { userId }, data: { ...clearSetup, recoveryHashes } });
      const updated = await tx.user.update({ where: { id: userId }, data: { twoFactorEnabled: true, securityVersion: { increment: 1 } } });
      await auditChange(tx, userId, "TWO_FACTOR_ENABLED");
      return { user: updated, codes, enabled: true };
    });
    if (!result) throw new BadRequestError("Invalid verification code.");
    return result;
  }

  async manage(userId: string, version: number, password: string, code: string, disable: boolean) {
    await this.checkPassword(userId, version, password);
    const result = await this.db.$transaction(async tx => {
      const user = await this.lockUser(tx, userId, version);
      const row = await tx.userTwoFactor.findUnique({ where: { userId } });
      if (!user.twoFactorEnabled || !row) throw new ConflictError("Two-factor authentication is not enabled.");
      if (!await this.verify(tx, row, code, true)) return null;
      const { codes, recoveryHashes } = disable ? { codes: [], recoveryHashes: [] } : recoveryCodes();
      if (disable) await tx.userTwoFactor.delete({ where: { userId } });
      else await tx.userTwoFactor.update({ where: { userId }, data: { ...clearChallenge, recoveryHashes } });
      const updated = await tx.user.update({ where: { id: userId }, data: { twoFactorEnabled: !disable, securityVersion: { increment: 1 } } });
      await auditChange(tx, userId, disable ? "TWO_FACTOR_DISABLED" : "TWO_FACTOR_RECOVERY_REPLACED");
      return { user: updated, codes, enabled: !disable };
    });
    if (!result) throw new BadRequestError("Invalid or already used verification code.");
    return result;
  }
}
