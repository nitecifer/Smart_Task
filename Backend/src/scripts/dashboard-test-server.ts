// Runs only against the dedicated local test schema. The normal API uses its
// configured database and never imports this fixture.
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== (process.env.DASHBOARD_TEST_DB_PORT ?? "5433") || url.pathname !== "/taskmanager" || url.searchParams.get("schema") !== "dashboard_e2e_20261218") {
    throw new Error("Dashboard tests require the isolated local dashboard schema");
  }
  const db = new PrismaClient();
  const passwordHash = await bcrypt.hash("Dashboard123!", 12);
  const roles = ["ADMIN", "TEAM_LEAD", "MEMBER", "VIEWER"] as const;
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const date = (days: number) => new Date(today.getTime() + days * 86400000);
  await db.organization.upsert({ where: { id: "dashboard-test-org" }, update: {}, create: { id: "dashboard-test-org", name: "Dashboard test team" } });
  for (const role of roles) {
    const id = "dashboard-" + role.toLowerCase();
    await db.user.upsert({ where: { id }, update: { passwordHash }, create: { id, name: role, email: id + "@example.test", passwordHash } });
    await db.orgMembership.upsert({
      where: { orgId_userId: { orgId: "dashboard-test-org", userId: id } },
      update: { role, customRoleId: null, deactivatedAt: null }, create: { orgId: "dashboard-test-org", userId: id, role },
    });
  }
  await db.organization.upsert({ where: { id: "dashboard-other-org" }, update: {}, create: { id: "dashboard-other-org", name: "Separate test organization" } });
  await db.orgMembership.upsert({ where: { orgId_userId: { orgId: "dashboard-other-org", userId: "dashboard-admin" } }, update: { role: "ADMIN", customRoleId: null, deactivatedAt: null }, create: { orgId: "dashboard-other-org", userId: "dashboard-admin", role: "ADMIN" } });
  const project = { orgId: "dashboard-test-org", ownerId: "dashboard-team_lead", name: "Launch", startDate: date(-10), deadline: date(5) };
  await db.project.upsert({ where: { id: "dashboard-launch" }, update: project, create: { id: "dashboard-launch", ...project, members: { create: [{ userId: "dashboard-member" }, { userId: "dashboard-viewer" }] } } });
  const privateProject = { orgId: "dashboard-test-org", ownerId: "dashboard-admin", name: "Private project" };
  await db.project.upsert({ where: { id: "dashboard-private" }, update: privateProject, create: { id: "dashboard-private", ...privateProject } });
  const taskInputs = [
    { id: "dashboard-task-done", title: "Finished design", status: "COMPLETED" as const, dueDate: date(-1), completedAt: date(0), createdAt: date(-1), assigneeId: "dashboard-member", projectId: "dashboard-launch" },
    { id: "dashboard-task-open", title: "Overdue review", status: "TODO" as const, dueDate: date(-1), completedAt: null, createdAt: date(-2), assigneeId: "dashboard-member", projectId: "dashboard-launch" },
    { id: "dashboard-task-progress", title: "Upcoming release", status: "IN_PROGRESS" as const, dueDate: date(1), completedAt: null, createdAt: date(0), assigneeId: "dashboard-team_lead", projectId: "dashboard-launch" },
    { id: "dashboard-task-private", title: "Private task", status: "TODO" as const, dueDate: date(0), completedAt: null, createdAt: date(-40), assigneeId: "dashboard-admin", projectId: "dashboard-private" },
  ];
  for (const { id, ...task } of taskInputs) {
    const data = { ...task, priority: "HIGH" as const, userId: "dashboard-team_lead", orgId: "dashboard-test-org" };
    await db.task.upsert({ where: { id }, update: data, create: { id, ...data } });
  }
  await db.$disconnect();
  const { installIntegrationTestFixture } = await import("./integration-test-fixture.js");
  installIntegrationTestFixture();
  const { app } = await import("../app.js");
  const { processAutomation } = await import("../services/automation.service.js");
  const { processIntegrations } = await import("../integrations/sync.js");
  let working = false;
  setInterval(async () => {
    if (working) return;
    working = true;
    try { await processAutomation(); await processIntegrations(); }
    catch (error) { console.error("Test automation tick failed", error); }
    finally { working = false; }
  }, 750).unref();
  app.listen(5015, "127.0.0.1", () => console.log("Dashboard test API ready"));
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
