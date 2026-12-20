import { setTimeout } from "node:timers/promises";
import { env } from "../config/env.js";
import { emailService } from "../container.js";
import { prisma } from "../lib/prisma.js";
import { canReceive } from "../repositories/notification.repository.js";
import { processAutomation } from "../services/automation.service.js";
import { processIntegrations } from "../integrations/sync.js";

async function sendNotifications() {
  if (!env.SMTP) return;
  const items = await prisma.notification.findMany({ where: { emailAttemptedAt: null }, orderBy: { createdAt: "asc" }, take: 50 });
  for (const item of items) {
    const result = await prisma.notification.updateMany({ where: { id: item.id, emailAttemptedAt: null }, data: { emailAttemptedAt: new Date() } });
    if (!result.count) continue;
    const [preferences, recipient] = await Promise.all([
      prisma.notificationPreference.findUnique({ where: { userId: item.userId } }),
      prisma.user.findUnique({ where: { id: item.userId }, select: { email: true } }),
    ]);
    if (!recipient || !preferences?.email || preferences.muted.includes(item.category) || !await canReceive(prisma, item)) continue;
    try {
      await emailService.send({ to: recipient.email, subject: "Smart Task Manager notification", text: `${item.message}. Open ${env.CLIENT_URL}/notifications to view it.`, html: "<p>There is a new notification in Smart Task Manager.</p>" });
    } catch {
      console.error("Notification email delivery failed", item.id);
    }
  }
}

async function main() {
  const interval = Number(process.env.AUTOMATION_POLL_MS ?? 15000);
  if (!Number.isInteger(interval) || interval < 5000 || interval > 3600000) throw new Error("AUTOMATION_POLL_MS must be between 5000 and 3600000");
  let running = true;
  process.once("SIGINT", () => { running = false; });
  process.once("SIGTERM", () => { running = false; });
  console.log("Automation worker started");
  while (running) {
    try {
      await processAutomation();
      await sendNotifications();
    } catch (error) {
      console.error("Automation worker tick failed", error instanceof Error ? error.name : "UnknownError");
    }
    try { await processIntegrations(); }
    catch (error) { console.error("Integration worker tick failed", error instanceof Error ? error.name : "UnknownError"); }
    if (running) await setTimeout(interval);
  }
  await prisma.$disconnect();
}

void main().catch(error => { console.error(error instanceof Error ? error.message : "Worker could not start"); process.exitCode = 1; });
