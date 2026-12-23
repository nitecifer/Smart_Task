// CONTROLLER LAYER — translates between HTTP and the service.
// Its only jobs:
//   1. read & validate input from the request
//   2. call the service
//   3. set cookies / status codes and send the JSON response
// No database calls, no password logic here.
//
// Note: Express 5 automatically sends errors thrown in async handlers to
// errorHandler, so no try/catch is needed.
import type { Request, Response } from "express";
import type { AuthService } from "../services/auth.service.js";
import type { PasswordResetService } from "../services/password-reset.service.js";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
  updateProfileSchema,
} from "../validators/auth.validators.js";
import { AUTH_COOKIE_NAME, authCookieOptions, clearAuthCookieOptions, clearMfaCookieOptions, MFA_COOKIE_NAME, mfaCookieOptions } from "../config/cookie.js";
import { AppError, UnauthorizedError } from "../utils/AppError.js";
import type { SessionKind, SessionRepository } from "../repositories/session.repository.js";
import type { SessionService } from "../services/session.service.js";
import { z } from "zod";
import { toPublicUser, type User } from "../types/user.types.js";
import type { TwoFactorService } from "../services/two-factor.service.js";

const verificationCode = z.string().trim().min(1).max(64);
const password = z.string().min(1).max(128);
const nonceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

function authenticated(req: Request) {
  if (!req.userId || req.securityVersion === undefined) throw new UnauthorizedError();
  return { id: req.userId, version: req.securityVersion };
}

function sessionIdentity(req: Request) {
  if (!req.sessionId) throw new UnauthorizedError();
  const { id, version } = authenticated(req);
  return { userId: id, securityVersion: version, sessionId: req.sessionId };
}

export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordReset: PasswordResetService,
    private readonly twoFactor: TwoFactorService,
    private readonly sessions: SessionService,
    private readonly sessionStore: SessionRepository,
  ) {}

  // POST /auth/forgot-password  { email }
  // Always the same answer, so it can't reveal which emails have accounts.
  forgotPassword = async (req: Request, res: Response) => {
    const { email } = forgotPasswordSchema.parse(req.body);
    await this.passwordReset.requestReset(email);
    res.json({ success: true, message: "If an account uses that email, we've sent a link to reset the password." });
  };

  // POST /auth/reset-password  { token, password }
  resetPassword = async (req: Request, res: Response) => {
    const { token, password } = resetPasswordSchema.parse(req.body);
    await this.passwordReset.resetPassword(token, password);
    // Any cookie this browser holds is now invalid, so clear it too.
    res.clearCookie(AUTH_COOKIE_NAME, clearAuthCookieOptions);
    res.json({ success: true, message: "Your password has been reset. Sign in with your new password." });
  };

  // Methods are arrow functions so "this" still works when Express calls them.

  // POST /auth/signup  { name, email, password }
  signup = async (req: Request, res: Response) => {
    const input = signupSchema.parse(req.body); // throws ZodError -> 400 if invalid
    const user = await this.authService.signup(input);
    await this.issueSession(req, res, user, "SIGN_UP");
    res.status(201).json({ success: true, data: { user: toPublicUser(user) } });
  };

  // POST /auth/login  { email, password }
  login = async (req: Request, res: Response) => {
    const input = loginSchema.parse(req.body);
    const result = await this.authService.login(input);
    if ("challenge" in result) {
      res.clearCookie(AUTH_COOKIE_NAME, clearAuthCookieOptions);
      res.cookie(MFA_COOKIE_NAME, result.challenge, mfaCookieOptions);
      res.status(202).json({ success: true, data: { requiresTwoFactor: true } });
      return;
    }
    await this.issueSession(req, res, result, "SIGN_IN");
    res.clearCookie(MFA_COOKIE_NAME, clearMfaCookieOptions);
    res.json({ success: true, data: { user: toPublicUser(result) } });
  };

  private async issueSession(req: Request, res: Response, user: User, kind: SessionKind) {
    const { token, maxAge } = await this.sessions.issue(user, req.get("user-agent") ?? "", kind);
    res.cookie(AUTH_COOKIE_NAME, token, { ...authCookieOptions, maxAge });
  }

  verifyTwoFactor = async (req: Request, res: Response) => {
    const challenge = nonceSchema.safeParse(req.cookies?.[MFA_COOKIE_NAME]);
    if (!challenge.success) throw new AppError(410, "Verification expired. Sign in again.");
    const { code } = z.object({ code: verificationCode }).parse(req.body);
    const user = await this.twoFactor.complete(challenge.data, code);
    await this.issueSession(req, res, user, "TWO_FACTOR");
    res.clearCookie(MFA_COOKIE_NAME, clearMfaCookieOptions);
    res.json({ success: true, data: { user: toPublicUser(user) } });
  };

  twoFactorStatus = async (req: Request, res: Response) => {
    res.json({ success: true, data: await this.twoFactor.status(authenticated(req).id) });
  };

  startTwoFactor = async (req: Request, res: Response) => {
    const { id, version } = authenticated(req);
    const input = z.object({ password }).parse(req.body);
    res.json({ success: true, data: await this.twoFactor.start(id, version, input.password) });
  };

  finishTwoFactor = async (req: Request, res: Response) => {
    const { id, version } = authenticated(req);
    const { setup, code } = z.object({ setup: nonceSchema, code: verificationCode }).parse(req.body);
    const result = await this.twoFactor.finish(id, version, setup, code);
    await this.issueSession(req, res, result.user, "SECURITY_CHANGE");
    res.json({ success: true, data: { enabled: result.enabled, codes: result.codes } });
  };

  manageTwoFactor = async (req: Request, res: Response) => {
    const { id, version } = authenticated(req);
    const input = z.object({ password, code: verificationCode, operation: z.enum(["regenerate", "disable"]) }).parse(req.body);
    const result = await this.twoFactor.manage(id, version, input.password, input.code, input.operation === "disable");
    await this.issueSession(req, res, result.user, "SECURITY_CHANGE");
    res.json({ success: true, data: { enabled: result.enabled, codes: result.codes } });
  };

  // POST /auth/logout
  logout = async (req: Request, res: Response) => {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (typeof token === "string") await this.sessions.signOut(token);
    res.clearCookie(AUTH_COOKIE_NAME, clearAuthCookieOptions);
    res.clearCookie(MFA_COOKIE_NAME, clearMfaCookieOptions);
    res.json({ success: true, message: "Logged out" });
  };

  // PATCH /auth/me  { name }
  updateMe = async (req: Request, res: Response) => {
    if (!req.userId) throw new UnauthorizedError();
    const { name } = updateProfileSchema.parse(req.body);
    const user = await this.authService.updateProfile(req.userId, name);
    res.json({ success: true, data: { user } });
  };

  // POST /auth/change-password  { currentPassword, newPassword }
  // Other devices are signed out; this one gets a fresh cookie.
  changePassword = async (req: Request, res: Response) => {
    const { id, version } = authenticated(req);
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const user = await this.authService.changePassword(id, version, currentPassword, newPassword);
    await this.issueSession(req, res, user, "SECURITY_CHANGE");
    res.json({ success: true, data: { user: toPublicUser(user) }, message: "Password changed. Other devices have been signed out." });
  };

  listSessions = async (req: Request, res: Response) => {
    res.json({ success: true, data: await this.sessionStore.list(sessionIdentity(req)) });
  };

  revokeSession = async (req: Request, res: Response) => {
    const id = z.uuid().parse(req.params.id);
    res.json({ success: true, data: { revoked: await this.sessionStore.revoke(sessionIdentity(req), id) } });
  };

  revokeOtherSessions = async (req: Request, res: Response) => {
    res.json({ success: true, data: { revoked: await this.sessionStore.revoke(sessionIdentity(req)) } });
  };

  // GET /auth/me/activity
  activity = async (req: Request, res: Response) => {
    if (!req.userId) throw new UnauthorizedError();
    res.json({ success: true, data: { stats: await this.authService.activity(req.userId) } });
  };

  // GET /auth/me  (requireAuth runs first and sets req.userId)
  me = async (req: Request, res: Response) => {
    if (!req.userId) throw new UnauthorizedError();
    const user = await this.authService.getCurrentUser(req.userId);
    res.json({ success: true, data: { user } });
  };
}
