// "Bouncer" middleware: put it in front of any route that needs a logged-in user.
// It reads the token cookie, verifies it, then loads the user from the database
// and attaches who they are (req.actor) for the route handlers.
//
// Why load the user every time instead of trusting the token?
// The token only says "this is user X". Their ROLE and whether they're still
// ACTIVE can change after the token was issued (an Admin demotes or deactivates
// them), and those changes must apply on the very next request.
//
// It's a factory: you give it the services it needs and it returns the middleware.
// So it depends on interfaces, not on JWT or Prisma directly.
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { ITokenService } from "../interfaces/ITokenService.js";
import type { IUserRepository } from "../interfaces/IUserRepository.js";
import { AUTH_COOKIE_NAME } from "../config/cookie.js";
import type { Actor } from "../types/user.types.js";
import { UnauthorizedError } from "../utils/AppError.js";
import { isRevoked } from "../repositories/session.repository.js";

// Tell TypeScript that Request objects can carry the signed-in user.
declare global {
  namespace Express {
    interface Request {
      userId?: string;
      securityVersion?: number;
      actor?: Actor;
    }
  }
}

export function createRequireAuth(tokens: ITokenService, users: IUserRepository): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (!token) {
      return next(new UnauthorizedError());
    }

    let userId: string;
    let issuedAtMs: number;
    let securityVersion: number;
    try {
      ({ userId, issuedAtMs, securityVersion } = tokens.verify(token));
    } catch {
      return next(new UnauthorizedError("Session expired or invalid, please log in again"));
    }
    if (await isRevoked(token)) return next(new UnauthorizedError("Session has been signed out"));

    const user = await users.findById(userId);
    if (!user || !user.isActive) {
      return next(new UnauthorizedError("Your session is no longer valid, please log in again"));
    }

    // A password reset ends every session that started before it.
    // (JWT times are whole seconds, so compare in seconds.)
    if (user.passwordChangedAt && issuedAtMs < user.passwordChangedAt.getTime()) {
      return next(new UnauthorizedError("Your password was changed, please log in again"));
    }
    if (user.securityVersion !== securityVersion) return next(new UnauthorizedError("Your security settings changed. Sign in again."));

    // Roles are per organization, so requireOrg sets req.actor (with the role)
    // on routes that work inside an org.
    req.userId = user.id;
    req.securityVersion = securityVersion;
    next(); // all good -> continue to the route handler
  };
}

// Use after requireAuth + requireOrg in a controller to get the actor.
export function getActor(req: Request): Actor {
  if (!req.actor) throw new UnauthorizedError();
  return req.actor;
}
