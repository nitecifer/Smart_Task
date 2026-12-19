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
import { AUTH_COOKIE_NAME, authCookieOptions, clearAuthCookieOptions } from "../config/cookie.js";
import { UnauthorizedError } from "../utils/AppError.js";
import { recordLogin } from "../repositories/audit.repository.js";
import type { ITokenService } from "../interfaces/ITokenService.js";
import { revokeSession } from "../repositories/session.repository.js";

export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordReset: PasswordResetService,
    private readonly tokens: ITokenService,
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
    const { user, token } = await this.authService.signup(input);

    res.cookie(AUTH_COOKIE_NAME, token, authCookieOptions);
    res.status(201).json({ success: true, data: { user } });
  };

  // POST /auth/login  { email, password }
  login = async (req: Request, res: Response) => {
    const input = loginSchema.parse(req.body);
    const { user, token } = await this.authService.login(input);
    await recordLogin(user.id);

    res.cookie(AUTH_COOKIE_NAME, token, authCookieOptions);
    res.json({ success: true, data: { user } });
  };

  // POST /auth/logout
  logout = async (req: Request, res: Response) => {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (typeof token === "string") {
      let expiresAt: number | undefined;
      try { expiresAt = this.tokens.verify(token).expiresAt; } catch { /* Expired or invalid token. */ }
      if (expiresAt) await revokeSession(token, expiresAt);
    }
    res.clearCookie(AUTH_COOKIE_NAME, clearAuthCookieOptions);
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
    if (!req.userId) throw new UnauthorizedError();
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const { user, token } = await this.authService.changePassword(req.userId, currentPassword, newPassword);
    res.cookie(AUTH_COOKIE_NAME, token, authCookieOptions);
    res.json({ success: true, data: { user }, message: "Password changed. Other devices have been signed out." });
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
