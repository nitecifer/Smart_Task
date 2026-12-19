// Maps URLs to controller methods for everything behind login.
//
// Two kinds of route:
//   signedIn = [requireAuth]              — about you: your orgs, your invites
//   inOrg    = [requireAuth, requireOrg]  — inside the org chosen by X-Org-Id:
//                                          projects, tasks, comments, dashboard, members
// Inside an org, req.actor.role is your role THERE. Finer rules ("only the
// project's Team Lead") need the project itself, so they live in the services.
import { Router, type RequestHandler } from "express";
import type { ProjectController } from "../controllers/project.controller.js";
import type { TaskController } from "../controllers/task.controller.js";
import type { OrgController } from "../controllers/org.controller.js";
import { requireRole } from "../middleware/requireRole.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { actorRateLimit } from "../middleware/actorRateLimit.js";

type Guards = RequestHandler[];

export function createProjectRouter(c: ProjectController, inOrg: Guards): Router {
  const router = Router();
  router.use(...inOrg);

  router.get("/", requirePermission("projects:read"), c.list);
  router.post("/", requirePermission("projects:create"), c.create);
  router.get("/:id", requirePermission("projects:read"), c.get);
  router.patch("/:id", requirePermission("projects:read"), c.update);
  router.delete("/:id", requirePermission("projects:delete"), c.delete);

  router.get("/:id/members", requirePermission("projects:read"), c.listMembers);
  router.post("/:id/members", requirePermission("teams:manage"), c.addMember);
  router.delete("/:id/members/:userId", requirePermission("teams:manage"), c.removeMember);

  return router;
}

export function createTaskRouter(c: TaskController, inOrg: Guards): Router {
  const router = Router();
  router.use(...inOrg);

  router.get("/", requirePermission("tasks:read"), c.list);
  router.post("/", requirePermission("tasks:create"), c.create);
  router.get("/:id", requirePermission("tasks:read"), c.get);
  router.patch("/:id", requirePermission("tasks:update"), c.update);
  router.delete("/:id", requirePermission("tasks:delete"), c.delete);

  router.get("/:id/comments", requirePermission("tasks:read"), c.listComments);
  router.post("/:id/comments", requirePermission("comments:write"), c.addComment);

  return router;
}

export function createCommentRouter(c: TaskController, inOrg: Guards): Router {
  const router = Router();
  router.use(...inOrg);

  router.patch("/:id", requirePermission("comments:write"), c.updateComment);
  router.delete("/:id", requirePermission("comments:write"), c.deleteComment);

  return router;
}

export function createDashboardRouter(c: TaskController, inOrg: Guards): Router {
  const router = Router();
  const reportPermission = requirePermission("reports:view", "tasks:read", "projects:read");
  router.get("/", ...inOrg, reportPermission, c.dashboard);
  router.get("/analytics", ...inOrg, reportPermission, c.analytics);
  router.get("/report", ...inOrg, reportPermission, actorRateLimit(20), c.analytics);
  return router;
}

// /orgs — your organizations (no org chosen yet)
export function createOrgsRouter(c: OrgController, signedIn: Guards): Router {
  const router = Router();
  router.use(...signedIn);
  router.get("/", c.list);
  router.post("/", c.create);
  return router;
}

// /invites — invitations sent to your email
export function createInvitesRouter(c: OrgController, signedIn: Guards): Router {
  const router = Router();
  router.use(...signedIn);
  router.get("/", c.myInvites);
  router.post("/:id/accept", c.accept);
  router.post("/:id/decline", c.decline);
  return router;
}

// /org — the current organization. Everyone in it can read; Admins change it.
export function createOrgRouter(c: OrgController, inOrg: Guards): Router {
  const router = Router();
  const admin = requireRole("ADMIN");
  router.use(...inOrg);

  router.get("/", c.current);
  router.patch("/", admin, c.rename);
  router.post("/leave", c.leave);

  router.get("/members", requirePermission("users:read"), c.members);
  router.patch("/members/:userId/role", admin, requirePermission("roles:manage"), c.setRole);
  router.patch("/members/:userId/status", admin, requirePermission("users:update"), c.updateStatus);
  router.delete("/members/:userId", admin, requirePermission("users:delete"), c.removeMember);

  router.get("/invites", admin, requirePermission("users:read"), c.listInvites);
  router.post("/invites", admin, requirePermission("users:create"), c.invite);
  router.delete("/invites/:id", admin, requirePermission("users:delete"), c.revokeInvite);

  return router;
}
