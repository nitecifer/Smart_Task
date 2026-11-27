// Maps URLs to controller methods for everything behind login.
// Every router here starts with requireAuth, so no handler runs for a stranger.
// Role rules that depend on a specific project or task are checked in the services.
import { Router, type RequestHandler } from "express";
import type { ProjectController } from "../controllers/project.controller.js";
import type { TaskController } from "../controllers/task.controller.js";
import type { AdminController } from "../controllers/admin.controller.js";
import { requireRole } from "../middleware/requireRole.js";

export function createProjectRouter(c: ProjectController, requireAuth: RequestHandler): Router {
  const router = Router();
  router.use(requireAuth);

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

export function createTaskRouter(c: TaskController, requireAuth: RequestHandler): Router {
  const router = Router();
  router.use(requireAuth);

  router.get("/", c.list);
  router.post("/", c.create);
  router.get("/:id", c.get);
  router.patch("/:id", c.update);
  router.delete("/:id", c.delete);

  router.get("/:id/comments", c.listComments);
  router.post("/:id/comments", c.addComment);

  return router;
}

export function createCommentRouter(c: TaskController, requireAuth: RequestHandler): Router {
  const router = Router();
  router.use(requireAuth);

  router.patch("/:id", c.updateComment);
  router.delete("/:id", c.deleteComment);

  return router;
}

export function createDashboardRouter(c: TaskController, requireAuth: RequestHandler): Router {
  const router = Router();
  router.get("/", requireAuth, c.dashboard);
  return router;
}

export function createAdminRouter(c: AdminController, requireAuth: RequestHandler): Router {
  const router = Router();
  router.use(requireAuth, requireRole("ADMIN")); // the whole section is Admin-only

  router.get("/users", c.listUsers);
  router.patch("/users/:id/role", c.setRole);
  router.patch("/users/:id/status", c.setStatus);

  return router;
}
