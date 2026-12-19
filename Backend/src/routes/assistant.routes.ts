import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { getActor } from "../middleware/requireAuth.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { actorRateLimit } from "../middleware/actorRateLimit.js";
import { assistantModelEnabled, draftTask } from "../services/assistant-draft.js";
import { projectInsights } from "../services/assistant-insights.js";

export function createAssistantRouter(guards: RequestHandler[]) {
  const router = Router();
  const privateResponse: RequestHandler = (_req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); };
  router.use(...guards, privateResponse);
  router.get("/settings", requirePermission("tasks:create"), (_req, res) => {
    res.json({ success: true, data: { modelEnabled: assistantModelEnabled() } });
  });
  router.post("/draft", requirePermission("tasks:create"), actorRateLimit(12), async (req, res) => {
    const { prompt, useModel } = z.object({ prompt: z.string().trim().min(3).max(1500), useModel: z.boolean().default(false) }).strict().parse(req.body);
    res.json({ success: true, data: await draftTask(prompt, useModel) });
  });
  router.get("/projects/:id", requirePermission("reports:view", "projects:read", "tasks:read"), actorRateLimit(30), async (req, res) => {
    const id = z.string().min(1).max(100).parse(req.params.id);
    res.json({ success: true, data: await projectInsights(getActor(req), id) });
  });
  return router;
}
