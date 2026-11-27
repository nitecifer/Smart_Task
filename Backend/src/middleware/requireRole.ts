// Route guard by role, for whole sections of the API (e.g. everything under /admin).
// Use it AFTER requireAuth:  router.use(requireAuth, requireRole("ADMIN"))
//
// Finer rules ("only the project's Team Lead") need the project itself, so
// they live in policies/access.policy.ts and are checked inside the services.
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Role } from "../types/user.types.js";
import { ForbiddenError, UnauthorizedError } from "../utils/AppError.js";

export function requireRole(...allowed: Role[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.actor) return next(new UnauthorizedError());
    if (!allowed.includes(req.actor.role)) return next(new ForbiddenError());
    next();
  };
}
