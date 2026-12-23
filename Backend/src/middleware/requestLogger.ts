// Logs one line per request once the response is sent, e.g.
//   PATCH /tasks/8f3c... 403 12ms  user=2b1a... (VIEWER)
//
// It's registered before the routes, but writes on "finish", so by then
// requireAuth has attached req.actor and we can show who made the call.
// Bodies, cookies and query values are never logged: they can hold passwords,
// tokens or personal data.
import type { NextFunction, Request, Response } from "express";

const COLORS = { ok: "\x1b[32m", redirect: "\x1b[36m", client: "\x1b[33m", server: "\x1b[31m", reset: "\x1b[0m" };

function colorFor(status: number): string {
  if (status >= 500) return COLORS.server;
  if (status >= 400) return COLORS.client;
  if (status >= 300) return COLORS.redirect;
  return COLORS.ok;
}

export function createRequestLogger({ colors }: { colors: boolean }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const start = process.hrtime.bigint();

    res.on("finish", () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const path = req.originalUrl.split("?")[0] // drop query values and session identifiers
      .replace(/^\/auth\/sessions\/(?!others(?:\/|$))[^/]+\/?$/i, "/auth/sessions/:id");
      const status = colors ? `${colorFor(res.statusCode)}${res.statusCode}${COLORS.reset}` : String(res.statusCode);
      const who = req.actor ? `  user=${req.actor.id} (${req.actor.role})` : "";
      console.log(`${req.method} ${path} ${status} ${ms.toFixed(0)}ms${who}`);
    });

    next();
  };
}
