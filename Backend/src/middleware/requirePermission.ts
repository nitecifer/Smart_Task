import type { RequestHandler } from "express";
import { hasPermission, type Permission } from "../policies/permissions.js";
import { ForbiddenError, UnauthorizedError } from "../utils/AppError.js";

export function requirePermission(...permissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.actor) return next(new UnauthorizedError());
    if (!permissions.every(p => hasPermission(req.actor!, p))) return next(new ForbiddenError("You do not have permission to perform this action"));
    next();
  };
}
