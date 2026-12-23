// Maps URLs to controller methods.
// Mounted under "/auth" in app.ts, so "/login" becomes "/auth/login".
import { Router, type RequestHandler } from "express";
import type { AuthController } from "../controllers/auth.controller.js";
import { createLoginRateLimit } from "../middleware/loginRateLimit.js";

export function createAuthRouter(controller: AuthController, requireAuth: RequestHandler): Router {
  const router = Router();
  const loginRateLimit = createLoginRateLimit({ limit: 5, windowMs: 15 * 60 * 1000 });
  const securityRateLimit = createLoginRateLimit({ limit: 15, windowMs: 5 * 60 * 1000 });

  router.use((_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); });

  router.post("/signup", controller.signup);
  router.post("/login", loginRateLimit, controller.login);
  router.post("/logout", controller.logout);
  router.post("/forgot-password", controller.forgotPassword);
  router.post("/reset-password", controller.resetPassword);
  router.get("/me", requireAuth, controller.me); // requireAuth runs first
  router.patch("/me", requireAuth, controller.updateMe);
  router.get("/me/activity", requireAuth, controller.activity);
  router.post("/change-password", requireAuth, controller.changePassword);
  router.get("/2fa", requireAuth, controller.twoFactorStatus);
  router.post("/2fa/setup", requireAuth, securityRateLimit, controller.startTwoFactor);
  router.post("/2fa/confirm", requireAuth, controller.finishTwoFactor);
  router.post("/2fa/manage", requireAuth, securityRateLimit, controller.manageTwoFactor);
  router.post("/2fa/verify", controller.verifyTwoFactor);
  router.get("/sessions", requireAuth, controller.listSessions);
  router.delete("/sessions/others", requireAuth, controller.revokeOtherSessions);
  router.delete("/sessions/:id", requireAuth, controller.revokeSession);

  return router;
}
