// CONTRACT for "something that can create and verify login tokens".
export interface TokenPayload {
  userId: string;
  securityVersion: number;
}

// What a verified token tells us. issuedAt (seconds since 1970) lets
// requireAuth reject tokens created before the password last changed.
export interface VerifiedToken extends TokenPayload {
  sessionId: string;
  issuedAt: number;
  issuedAtMs: number;
  expiresAt: number;
}

export interface ITokenService {
  sign(payload: TokenPayload): string;
  /** Returns the payload, or throws if the token is invalid/expired. */
  verify(token: string): VerifiedToken;
}
