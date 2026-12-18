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

type Guards = RequestHandler[];

export function createProjectRouter(c: ProjectController, inOrg: Guards): Router {
  const router = Router();
  router.use(...inOrg);

  router.get("/", c.list);
  router.post("/", c.create);
  router.get("/:id", c.get);
  router.patch("/:id", c.update);
  router.delete("/:id", c.delete);

  router.get("/:id/members", c.listMembers);
  router.post("/:id/members", c.addMember);
  router.delete("/:id/members/:userId", c.removeMember);

  return router;
}

export function createTaskRouter(c: TaskController, inOrg: Guards): Router {
  const router = Router();
  router.use(...inOrg);

  router.get("/", c.list);
  router.post("/", c.create);
  router.get("/:id", c.get);
  router.patch("/:id", c.update);
  router.delete("/:id", c.delete);

  router.get("/:id/comments", c.listComments);
  router.post("/:id/comments", c.addComment);

  return router;
}

export function createCommentRouter(c: TaskController, inOrg: Guards): Router {
  const router = Router();
  router.use(...inOrg);

  router.patch("/:id", c.updateComment);
  router.delete("/:id", c.deleteComment);

  return router;
}

export function createDashboardRouter(c: TaskController, inOrg: Guards): Router {
  const router = Router();
  router.get("/", ...inOrg, c.dashboard);
  router.get("/analytics", ...inOrg, c.analytics);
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

  router.get("/members", c.members);
  router.patch("/members/:userId/role", admin, c.setRole);
  router.patch("/members/:userId/status", admin, c.updateStatus);
  router.delete("/members/:userId", admin, c.removeMember);

  router.get("/invites", admin, c.listInvites);
  router.post("/invites", admin, c.invite);
  router.delete("/invites/:id", admin, c.revokeInvite);

  return router;
}
