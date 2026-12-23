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
import { AUTH_COOKIE_NAME } from "../config/cookie.js";
import type { Actor } from "../types/user.types.js";
import { UnauthorizedError } from "../utils/AppError.js";
import type { SessionRepository } from "../repositories/session.repository.js";

// Tell TypeScript that Request objects can carry the signed-in user.
declare global {
  namespace Express {
    interface Request {
      userId?: string;
      securityVersion?: number;
      sessionId?: string;
      actor?: Actor;
    }
  }
}

export function createRequireAuth(tokens: ITokenService, sessions: SessionRepository): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const token = req.cookies?.[AUTH_COOKIE_NAME];
    if (!token) {
      return next(new UnauthorizedError());
    }

    let claims;
    try {
      claims = tokens.verify(token);
    } catch {
      return next(new UnauthorizedError("Session expired or invalid, please log in again"));
    }
    if (!await sessions.isActive(claims)) return next(new UnauthorizedError("Your session has ended. Sign in again."));

    // Roles are per organization, so requireOrg sets req.actor (with the role)
    // on routes that work inside an org.
    req.userId = claims.userId;
    req.securityVersion = claims.securityVersion;
    req.sessionId = claims.sessionId;
    next(); // all good -> continue to the route handler
  };
}

// Use after requireAuth + requireOrg in a controller to get the actor.
export function getActor(req: Request): Actor {
  if (!req.actor) throw new UnauthorizedError();
  return req.actor;
}
