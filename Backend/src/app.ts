// Builds the Express app: plugs in middleware and routes, in order.
// The order matters! A request flows top-to-bottom through this list.
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { env } from "./config/env.js";
import { createAuthRouter } from "./routes/auth.routes.js";
import { createAccessRouter } from "./routes/access.routes.js";
import { createTaskExtrasRouter } from "./routes/task-extras.routes.js";
import { createAutomationRouter } from "./routes/automation.routes.js";
import { createCollaborationRouter } from "./routes/collaboration.routes.js";
import { createAssistantRouter } from "./routes/assistant.routes.js";
import { createIntegrationRouter, createIntegrationWebhookRouter } from "./routes/integration.routes.js";
import {
  createCommentRouter,
  createDashboardRouter,
  createInvitesRouter,
  createOrgRouter,
  createOrgsRouter,
  createProjectRouter,
  createTaskRouter,
} from "./routes/app.routes.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { authController, orgController, projectController, requireAuth, requireOrg, taskController, taskService } from "./container.js";

export const app = express();

// Vercel terminates HTTPS in front of Express. Trust that first proxy so
// security middleware sees the visitor IP rather than one shared proxy IP.
app.set("trust proxy", 1);

// 1. CORS: the browser blocks requests from localhost:3000 to localhost:5000
//    unless the API says it's allowed. credentials: true lets cookies travel along.
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));

// Log every request (method, path, status, time, and who made it).
// Colours only in development, so production logs stay plain text.
app.use(createRequestLogger({ colors: !env.isProduction }));

// 2. Parse JSON bodies into req.body (limit size to avoid huge payloads)
app.use("/integrations/webhooks", createIntegrationWebhookRouter());
app.use("/tasks/:taskId/attachments", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "100kb" }));

// 3. Parse the Cookie header into req.cookies
app.use(cookieParser());

// Simple endpoint to check the server is alive
app.get("/health", (_req, res) => {
  res.json({ success: true, message: "API is running" });
});

// 4. Routes
app.use("/auth", createAuthRouter(authController, requireAuth));
// Signed in, no organization needed
const signedIn = [requireAuth];
app.use("/orgs", createOrgsRouter(orgController, signedIn));
app.use("/invites", createInvitesRouter(orgController, signedIn));

// Inside the organization named by the X-Org-Id header
const inOrg = [requireAuth, requireOrg];
app.use("/integrations", createIntegrationRouter(inOrg));
app.use("/assistant", createAssistantRouter(inOrg));
app.use("/collaboration", createCollaborationRouter(taskService, inOrg));
app.use("/automation", createAutomationRouter(inOrg));
app.use("/org/access", createAccessRouter(inOrg));
app.use("/org", createOrgRouter(orgController, inOrg));
app.use("/projects", createProjectRouter(projectController, inOrg));
app.use("/tasks", createTaskExtrasRouter(taskService, inOrg));
app.use("/tasks", createTaskRouter(taskController, inOrg));
app.use("/comments", createCommentRouter(taskController, inOrg));
app.use("/dashboard", createDashboardRouter(taskController, inOrg));

// 5. Nothing matched -> 404
app.use(notFound);

// 6. Errors from anywhere above end up here (must be last)
app.use(errorHandler);

// Vercel's Express runtime loads this module as a serverless function.
export default app;
