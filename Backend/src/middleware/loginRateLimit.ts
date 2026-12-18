import type { NextFunction, Request, RequestHandler, Response } from "express";

type Bucket = { attempts: number; resetAt: number };

// Login throttling is deliberately dependency-free. It limits repeated failed
// requests per client and clears the bucket after a successful sign-in.
export function createLoginRateLimit(options: { limit: number; windowMs: number }): RequestHandler {
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const existing = buckets.get(key);
    const bucket = !existing || existing.resetAt <= now
      ? { attempts: 0, resetAt: now + options.windowMs }
      : existing;

    if (bucket.attempts >= options.limit) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        success: false,
        message: "Too many sign-in attempts. Please try again later.",
      });
    }

    bucket.attempts += 1;
    buckets.set(key, bucket);

    res.once("finish", () => {
      if (res.statusCode < 400) buckets.delete(key);
      // Opportunistic cleanup keeps memory bounded without a background timer.
      if (buckets.size > 500) {
        const cleanupAt = Date.now();
        for (const [bucketKey, value] of buckets) {
          if (value.resetAt <= cleanupAt) buckets.delete(bucketKey);
        }
      }
    });

    next();
  };
}
