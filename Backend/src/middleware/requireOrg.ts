// "Which organization?" middleware. Use it AFTER requireAuth on any route
// that works inside an organization (projects, tasks, dashboard, members).
//
// The frontend sends the chosen org in the X-Org-Id header. We never trust it:
// we look up the person's membership in that org, and their role there becomes
// the role every permission check uses (req.actor.role).
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { IOrgRepository } from "../interfaces/IOrgRepository.js";
import { BadRequestError, ForbiddenError, NotFoundError, UnauthorizedError } from "../utils/AppError.js";

export const ORG_HEADER = "x-org-id";

export function createRequireOrg(orgs: IOrgRepository): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (!req.userId) return next(new UnauthorizedError());

    const orgId = req.header(ORG_HEADER);
    if (!orgId) return next(new BadRequestError("Choose an organization first (send its id in the X-Org-Id header)"));

    const membership = await orgs.findMembership(orgId, req.userId);
    // Not a member looks the same as "doesn't exist", so orgs can't be probed.
    if (!membership) return next(new NotFoundError("Organization not found"));
    // Deactivated here by an Admin: blocked from this org on the very next request.
    if (!membership.active) {
      return next(new ForbiddenError("Your access to this organization has been turned off by an Admin"));
    }

    req.actor = { id: req.userId, role: membership.role, orgId, permissions: membership.permissions };
    next();
  };
}
