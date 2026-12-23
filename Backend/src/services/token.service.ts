// Implements ITokenService using JWT (JSON Web Token).
// A JWT is a signed "ID card" containing the user's id. Because it is signed
// with a secret, nobody can change it without us noticing.
import jwt, { type SignOptions } from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import type { ITokenService, TokenPayload, VerifiedToken } from "../interfaces/ITokenService.js";

export class JwtTokenService implements ITokenService {
  constructor(
    private readonly secret: string,
    private readonly expiresIn: string,
  ) {}

  sign(payload: TokenPayload): string {
    return jwt.sign({ userId: payload.userId, securityVersion: payload.securityVersion, issuedAtMs: Date.now() }, this.secret, {
      expiresIn: this.expiresIn as SignOptions["expiresIn"],
      jwtid: randomUUID(),
    });
  }

  verify(token: string): VerifiedToken {
    const decoded = jwt.verify(token, this.secret, { algorithms: ["HS256"] }); // throws if invalid or expired
    if (typeof decoded === "string" || typeof decoded.userId !== "string" || typeof decoded.jti !== "string" || typeof decoded.iat !== "number" || typeof decoded.exp !== "number") {
      throw new Error("Malformed token");
    }
    const securityVersion = decoded.securityVersion ?? 0;
    if (!Number.isSafeInteger(securityVersion) || securityVersion < 0) throw new Error("Malformed token");
    return { userId: decoded.userId, sessionId: decoded.jti, securityVersion, issuedAt: decoded.iat, issuedAtMs: typeof decoded.issuedAtMs === "number" ? decoded.issuedAtMs : decoded.iat * 1000, expiresAt: decoded.exp };
  }
}
