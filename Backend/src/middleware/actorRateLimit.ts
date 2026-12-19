import type { RequestHandler } from "express";
import { getActor } from "./requireAuth.js";

export function actorRateLimit(limit: number): RequestHandler {
  const requests = new Map<string, { count: number; expires: number }>();
  return (req, res, next) => {
    const { id, orgId } = getActor(req);
    const key = JSON.stringify([orgId, id]);
    const now = Date.now();
    if (requests.size > 1000) {
      for (const [storedKey, bucket] of requests) if (bucket.expires <= now) requests.delete(storedKey);
    }
    const existing = requests.get(key);
    const bucket = existing && existing.expires > now ? existing : { count: 0, expires: now + 60000 };
    if (bucket.count >= limit || (!existing && requests.size >= 5000)) {
      res.set("Retry-After", String(Math.ceil((bucket.expires - now) / 1000))).status(429).json({ success: false, message: "Too many requests. Try again shortly." });
      return;
    }
    bucket.count++;
    requests.set(key, bucket);
    next();
  };
}
