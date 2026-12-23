import type { ITokenService } from "../interfaces/ITokenService.js";
import type { SessionKind, SessionRepository } from "../repositories/session.repository.js";

// User agent values are untrusted hints. Store only a recognized label, never the raw header.
function deviceLabel(userAgent: string) {
  const agent = userAgent.slice(0, 512);
  const browser = /Edg(?:A|iOS)?\//.test(agent) ? "Edge"
    : /OPR\/|Opera Mini/.test(agent) ? "Opera"
    : /Firefox\/|FxiOS\//.test(agent) ? "Firefox"
    : /Chrome\/|CriOS\//.test(agent) ? "Chrome"
    : /Safari\//.test(agent) ? "Safari" : "Unknown browser";
  const platform = /iPad|iPhone|iPod/.test(agent) ? "iOS"
    : /Android/.test(agent) ? "Android"
    : /Windows/.test(agent) ? "Windows"
    : /Macintosh/.test(agent) ? "macOS"
    : /CrOS/.test(agent) ? "ChromeOS"
    : /Linux/.test(agent) ? "Linux" : null;
  return platform ? `${browser} on ${platform}` : browser;
}

export class SessionService {
  constructor(private readonly tokens: ITokenService, private readonly repository: SessionRepository) {}

  async issue(user: { id: string; securityVersion: number }, agent: string, kind: SessionKind) {
    const token = this.tokens.sign({ userId: user.id, securityVersion: user.securityVersion });
    const claims = this.tokens.verify(token);
    await this.repository.create(claims, deviceLabel(agent), kind);
    return { token, maxAge: Math.max(0, claims.expiresAt * 1000 - Date.now()) };
  }

  async signOut(token: string) {
    let claims;
    try { claims = this.tokens.verify(token); } catch { return; }
    await this.repository.signOut(claims);
  }
}
