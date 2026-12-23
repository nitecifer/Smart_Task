import type { Prisma, PrismaClient } from "@prisma/client";
import type { VerifiedToken } from "../interfaces/ITokenService.js";
import { BadRequestError, NotFoundError, UnauthorizedError } from "../utils/AppError.js";
import { recordLogin } from "./audit.repository.js";

const HISTORY_MS = 30 * 24 * 60 * 60 * 1000;
const ACTIVITY_INTERVAL = 5 * 60 * 1000;
export type SessionKind = "SIGN_IN" | "TWO_FACTOR" | "SIGN_UP" | "SECURITY_CHANGE";
type Identity = Pick<VerifiedToken, "sessionId" | "userId" | "securityVersion">;
const metadata = { id: true, device: true, kind: true, createdAt: true, lastSeenAt: true, expiresAt: true, revokedAt: true, securityVersion: true } as const;

export class SessionRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(token: VerifiedToken, device: string, kind: SessionKind) {
    const now = new Date();
    await this.db.$transaction(async tx => {
      await this.lockAccount(tx, token);
      await tx.authSession.deleteMany({ where: { userId: token.userId, expiresAt: { lt: new Date(now.getTime() - HISTORY_MS) } } });
      await tx.authSession.create({ data: {
        id: token.sessionId, userId: token.userId, securityVersion: token.securityVersion,
        createdAt: now, lastSeenAt: now, expiresAt: new Date(token.expiresAt * 1000), device, kind,
      } });
      if (kind === "SIGN_IN" || kind === "TWO_FACTOR") await recordLogin(tx, token.userId, now);
    });
  }

  async isActive(token: VerifiedToken) {
    const now = new Date();
    const where = {
      id: token.sessionId, ...this.activeWhere(token, now),
      user: { isActive: true, securityVersion: token.securityVersion, OR: [{ passwordChangedAt: null }, { passwordChangedAt: { lte: new Date(token.issuedAtMs) } }] },
    };
    const session = await this.db.authSession.findFirst({ where, select: { lastSeenAt: true } });
    if (!session) return false;
    const cutoff = new Date(now.getTime() - ACTIVITY_INTERVAL);
    if (session.lastSeenAt <= cutoff) await this.db.authSession.updateMany({ where: { ...where, lastSeenAt: { lte: cutoff } }, data: { lastSeenAt: now } });
    return true;
  }

  async list(identity: Identity) {
    const now = new Date();
    const [active, history] = await this.db.$transaction([
      this.db.authSession.findMany({ where: this.activeWhere(identity, now), orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }], select: metadata }),
      this.db.authSession.findMany({ where: { userId: identity.userId, kind: { in: ["SIGN_UP", "SIGN_IN", "TWO_FACTOR"] }, createdAt: { gte: new Date(now.getTime() - HISTORY_MS) } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 20, select: metadata }),
    ]);
    const devices = active.map(({ id, device, createdAt, lastSeenAt, expiresAt }) => ({ id, device, createdAt, lastSeenAt, expiresAt, current: id === identity.sessionId }));
    const activity = history.map(({ id, device, kind, createdAt, revokedAt, expiresAt, securityVersion }) => ({
      id, device, kind, createdAt,
      status: revokedAt ? "SIGNED_OUT" : securityVersion !== identity.securityVersion ? "SECURITY_CHANGED" : expiresAt <= now ? "EXPIRED" : "ACTIVE",
    }));
    return { devices, activity };
  }

  async signOut(token: VerifiedToken) {
    await this.db.authSession.updateMany({ where: { id: token.sessionId, ...this.activeWhere(token, new Date()) }, data: { revokedAt: new Date() } });
  }

  async revoke(identity: Identity, target?: string) {
    if (target === identity.sessionId) throw new BadRequestError("Use Sign out to end your current session.");
    return this.db.$transaction(async tx => {
      await this.lockAccount(tx, identity);
      const now = new Date();
      const scope = this.activeWhere(identity, now);
      if (!await tx.authSession.findFirst({ where: { id: identity.sessionId, ...scope }, select: { id: true } })) throw new UnauthorizedError("Sign in again to manage devices.");
      const { count } = await tx.authSession.updateMany({ where: { ...scope, id: target ?? { not: identity.sessionId } }, data: { revokedAt: now } });
      if (target && !count) throw new NotFoundError("Active session not found.");
      return count;
    });
  }

  private activeWhere(identity: Identity, now: Date) {
    return { userId: identity.userId, securityVersion: identity.securityVersion, revokedAt: null, expiresAt: { gt: now } };
  }

  private async lockAccount(tx: Prisma.TransactionClient, identity: Pick<Identity, "userId" | "securityVersion">) {
    const [account] = await tx.$queryRaw<{ securityVersion: number; isActive: boolean }[]>`SELECT "securityVersion", "isActive" FROM "User" WHERE id = ${identity.userId} FOR UPDATE`;
    if (!account?.isActive || account.securityVersion !== identity.securityVersion) throw new UnauthorizedError("Sign in again to continue.");
  }
}
