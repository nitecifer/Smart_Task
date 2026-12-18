// Maps URLs to controller methods.
// Mounted under "/auth" in app.ts, so "/login" becomes "/auth/login".
import { Router, type RequestHandler } from "express";
import type { AuthController } from "../controllers/auth.controller.js";
import { createLoginRateLimit } from "../middleware/loginRateLimit.js";

export function createAuthRouter(controller: AuthController, requireAuth: RequestHandler): Router {
  const router = Router();
  const loginRateLimit = createLoginRateLimit({ limit: 5, windowMs: 15 * 60 * 1000 });

  router.post("/signup", controller.signup);
  router.post("/login", loginRateLimit, controller.login);
  router.post("/logout", controller.logout);
  router.post("/forgot-password", controller.forgotPassword);
  router.post("/reset-password", controller.resetPassword);
  router.get("/me", requireAuth, controller.me); // requireAuth runs first
  router.patch("/me", requireAuth, controller.updateMe);
  router.get("/me/activity", requireAuth, controller.activity);
  router.post("/change-password", requireAuth, controller.changePassword);

  return router;
}
