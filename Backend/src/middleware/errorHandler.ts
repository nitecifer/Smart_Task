// Centralised error handling (required by the PRD).
// Any error thrown in a route ends up here and becomes a consistent JSON response:
//   { "success": false, "message": "...", "errors"?: {...} }
import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/AppError.js";
import { recordAudit } from "../repositories/audit.repository.js";
import { Prisma } from "@prisma/client";

export function notFound(req: Request, res: Response) {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
}

export async function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  // express.json() rejects malformed and oversized bodies before a route runs.
  // Keep those client errors out of the generic 500 handler below.
  const parserType = err && typeof err === "object" && "type" in err ? err.type : undefined;
  if (parserType === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "Malformed JSON body" });
  }
  if (parserType === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Request body is too large" });
  }

  // 1. Validation errors from Zod -> 400 Bad Request, with a message per field
  if (err instanceof ZodError) {
    const errors: Record<string, string> = {};
    for (const issue of err.issues) {
      const field = issue.path.join(".") || "body";
      errors[field] ??= issue.message;
    }
    return res.status(400).json({ success: false, message: "Validation failed", errors });
  }

  // 2. Errors we threw on purpose (AppError) -> use their status code
  if (err instanceof AppError) {
    if (req.actor && (err.statusCode === 403 || err.statusCode === 404)) {
      try { await recordAudit(req.actor, "ACCESS_DENIED", null, { method: req.method, status: err.statusCode }); }
      catch { console.error("Audit write failed"); }
    }
    return res
      .status(err.statusCode)
      .json({ success: false, message: err.message, ...(err.errors ? { errors: err.errors } : {}) });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    return res.status(409).json({ success: false, message: "A record with those details already exists" });
  }

  // 3. Anything else is a bug/unexpected -> log it, but don't leak details to the user
  console.error("Unexpected request failure", err instanceof Error ? err.name : "Unknown error");
  res.status(500).json({ success: false, message: "Something went wrong" });
}
