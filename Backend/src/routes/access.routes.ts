import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { getActor } from "../middleware/requireAuth.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { PERMISSIONS, PERMISSION_GROUPS, SYSTEM_PERMISSIONS, effectivePermissions } from "../policies/permissions.js";
import { lockOrg, protectLastAdmin } from "../repositories/org-write-lock.js";
import { auditData } from "../repositories/audit.repository.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../utils/AppError.js";
import type { Actor } from "../types/user.types.js";

const roleInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).default(""),
  baseRole: z.enum(["TEAM_LEAD", "MEMBER", "VIEWER"]),
  permissions: z.array(z.string()).max(PERMISSIONS.length),
});
const roleEdit = roleInput.omit({ baseRole: true });
const memberInput = z.object({ userIds: z.array(z.string().min(1)).min(1).max(100), active: z.boolean() });
const teamInput = z.object({ name: z.string().trim().min(1).max(100), members: z.array(z.object({ userId: z.string().min(1), isLead: z.boolean().default(false) })).max(100) });

function validateRole(name: string, baseRole: "TEAM_LEAD" | "MEMBER" | "VIEWER", permissions: string[]) {
  const reserved = ["admin", "team lead", "team_lead", "employee", "member", "viewer", "user"];
  if (reserved.includes(name.toLowerCase())) throw new BadRequestError("Choose a distinct custom role name");
  const allowed = effectivePermissions(baseRole, permissions);
  if (allowed.length !== new Set(permissions).size) throw new ForbiddenError("Permissions exceed the selected system role's delegation scope");
  return allowed;
}

async function adminWrite<T>(actor: Actor, work: (tx: Prisma.TransactionClient) => Promise<T>) {
  if (actor.role !== "ADMIN") throw new ForbiddenError("Only organization administrators can manage roles");
  return prisma.$transaction(async tx => {
    await lockOrg(tx, actor.orgId, actor.id);
    return work(tx);
  });
}
const roleWhere = (actor: Actor, id: string) => ({ id, orgId: actor.orgId });

export function createAccessRouter(guards: RequestHandler[]) {
  const router = Router();
  router.use(...guards);

  router.get("/roles", requirePermission("roles:manage"), async (req, res) => {
    const actor = getActor(req);
    const [roles, members] = await Promise.all([
      prisma.customRole.findMany({ where: { orgId: actor.orgId }, orderBy: { name: "asc" }, include: { _count: { select: { members: true } }, members: { select: { user: { select: { id: true, name: true } } }, take: 100 } } }),
      prisma.orgMembership.findMany({ where: { orgId: actor.orgId }, select: { user: { select: { id: true, name: true, email: true } }, role: true, customRoleId: true, deactivatedAt: true }, orderBy: { user: { name: "asc" } } }),
    ]);
    res.json({ success: true, data: { roles, members, registry: PERMISSION_GROUPS, system: SYSTEM_PERMISSIONS, actorId: actor.id } });
  });
  router.post("/roles", requirePermission("roles:manage"), async (req, res) => {
    const actor = getActor(req);
    const input = roleInput.parse(req.body);
    const permissions = validateRole(input.name, input.baseRole, input.permissions);
    const role = await adminWrite(actor, async tx => {
      const row = await tx.customRole.create({ data: { ...input, permissions, orgId: actor.orgId } });
      await tx.auditLog.create({ data: auditData(actor, "ROLE_CREATED", row.id, { name: row.name, baseRole: row.baseRole, permissions }) });
      return row;
    });
    res.status(201).json({ success: true, data: { role } });
  });
  router.patch("/roles/:id", requirePermission("roles:manage"), async (req, res) => {
    const actor = getActor(req);
    const id = z.string().parse(req.params.id);
    const input = roleEdit.parse(req.body);
    const role = await adminWrite(actor, async tx => {
      const row = await tx.customRole.findFirst({ where: roleWhere(actor, id) });
      if (!row) throw new NotFoundError("Custom role not found");
      if (row.baseRole === "ADMIN") throw new ForbiddenError();
      const permissions = validateRole(input.name, row.baseRole, input.permissions);
      const updated = await tx.customRole.update({ where: { id: row.id }, data: { ...input, permissions } });
      await tx.auditLog.create({ data: auditData(actor, "ROLE_UPDATED", row.id, { name: input.name, before: row.permissions, after: permissions }) });
      return updated;
    });
    res.json({ success: true, data: { role } });
  });
  router.delete("/roles/:id", requirePermission("roles:manage"), async (req, res) => {
    const actor = getActor(req);
    const id = z.string().parse(req.params.id);
    await adminWrite(actor, async tx => {
      const row = await tx.customRole.findFirst({ where: roleWhere(actor, id), include: { _count: { select: { members: true } } } });
      if (!row) throw new NotFoundError("Custom role not found");
      if (row._count.members) throw new ConflictError("Remove all assignments before deleting this role");
      await tx.customRole.delete({ where: { id: row.id } });
      await tx.auditLog.create({ data: auditData(actor, "ROLE_DELETED", row.id, { name: row.name }) });
    });
    res.json({ success: true, data: {} });
  });
  router.patch("/members/:userId/custom-role", requirePermission("roles:manage"), async (req, res) => {
    const actor = getActor(req);
    const userId = z.string().parse(req.params.userId);
    const { roleId } = z.object({ roleId: z.string().min(1) }).parse(req.body);
    if (userId === actor.id) throw new BadRequestError("You cannot change your own role");
    await adminWrite(actor, async tx => {
      const role = await tx.customRole.findFirst({ where: roleWhere(actor, roleId) });
      if (!role || role.baseRole === "ADMIN") throw new NotFoundError("Custom role not found");
      await protectLastAdmin(tx, actor.orgId, userId);
      await tx.orgMembership.update({ where: { orgId_userId: { orgId: actor.orgId, userId } }, data: { role: role.baseRole, customRoleId: role.id } });
      await tx.auditLog.create({ data: auditData(actor, "CUSTOM_ROLE_ASSIGNED", userId, { roleId }) });
    });
    res.json({ success: true, data: {} });
  });
  router.patch("/members/bulk-status", requirePermission("users:update"), async (req, res) => {
    const actor = getActor(req);
    const { userIds, active } = memberInput.parse(req.body);
    if (userIds.includes(actor.id)) throw new BadRequestError("You cannot change your own access");
    await adminWrite(actor, async tx => {
      for (const id of new Set(userIds)) {
        if (!active) await protectLastAdmin(tx, actor.orgId, id);
        const result = await tx.orgMembership.updateMany({ where: { orgId: actor.orgId, userId: id }, data: { deactivatedAt: active ? null : new Date() } });
        if (!result.count) throw new NotFoundError("Member not found");
        await tx.auditLog.create({ data: auditData(actor, active ? "USER_ACTIVATED" : "USER_SUSPENDED", id) });
      }
    });
    res.json({ success: true, data: {} });
  });
  router.get("/audit", requirePermission("audit:read"), async (req, res) => {
    const actor = getActor(req);
    const query = z.object({ q: z.string().max(100).optional(), event: z.string().max(80).optional(), page: z.coerce.number().int().min(1).max(10000).default(1) }).parse(req.query);
    const where: Prisma.AuditLogWhereInput = { orgId: actor.orgId, ...(query.event ? { event: query.event } : {}), ...(query.q ? { OR: [{ event: { contains: query.q, mode: "insensitive" } }, { target: { contains: query.q, mode: "insensitive" } }, { actorId: { contains: query.q, mode: "insensitive" } }] } : {}) };
    const [entries, total] = await prisma.$transaction([
      prisma.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (query.page - 1) * 25, take: 25 }),
      prisma.auditLog.count({ where }),
    ]);
    const people = await prisma.user.findMany({ where: { id: { in: entries.flatMap(e => e.actorId ? [e.actorId] : []) } }, select: { id: true, name: true } });
    const names = new Map(people.map(person => [person.id, person.name]));
    res.json({ success: true, data: { entries: entries.map(e => ({ ...e, actorName: e.actorId ? names.get(e.actorId) ?? "Former member" : "System" })), total, page: query.page, pageSize: 25 } });
  });

  router.get("/teams", requirePermission("teams:manage"), async (req, res) => {
    const actor = getActor(req);
    const teams = await prisma.team.findMany({ where: { orgId: actor.orgId, ...(actor.role === "ADMIN" ? {} : { members: { some: { userId: actor.id, isLead: true } } }) }, include: { members: { include: { membership: { select: { user: { select: { name: true } }, role: true, deactivatedAt: true } } } } }, orderBy: { name: "asc" } });
    res.json({ success: true, data: { teams } });
  });
  router.post("/teams", requirePermission("teams:manage"), async (req, res) => {
    const actor = getActor(req);
    const input = teamInput.parse(req.body);
    const team = await adminWrite(actor, async tx => {
      await checkTeamMembers(tx, actor.orgId, input.members);
      const result = await tx.team.create({ data: { name: input.name, orgId: actor.orgId } });
      if (input.members.length) await tx.teamMembership.createMany({ data: input.members.map(member => ({ teamId: result.id, orgId: actor.orgId, ...member })) });
      await tx.auditLog.create({ data: auditData(actor, "TEAM_CREATED", result.id, { name: input.name }) });
      return result;
    });
    res.status(201).json({ success: true, data: { team } });
  });
  router.patch("/teams/:id", requirePermission("teams:manage"), async (req, res) => {
    const actor = getActor(req);
    const id = z.string().parse(req.params.id);
    const input = teamInput.parse(req.body);
    await prisma.$transaction(async tx => {
      await lockOrg(tx, actor.orgId, actor.role === "ADMIN" ? actor.id : undefined);
      const team = await tx.team.findFirst({ where: { id, orgId: actor.orgId }, include: { members: true } });
      if (!team) throw new NotFoundError("Team not found");
      if (actor.role !== "ADMIN") {
        const current = await tx.orgMembership.findFirst({ where: { orgId: actor.orgId, userId: actor.id, role: "TEAM_LEAD", deactivatedAt: null, user: { isActive: true } }, include: { customRole: true } });
        const leads = team.members.filter(m => m.isLead).map(m => m.userId);
        if (!current || !effectivePermissions(current.role, current.customRole?.permissions).includes("teams:manage") || !leads.includes(actor.id)) throw new ForbiddenError();
        if (input.members.filter(m => m.isLead).some(m => !leads.includes(m.userId)) || leads.some(id => !input.members.some(m => m.isLead && m.userId === id))) throw new ForbiddenError("Only Admins can change team leadership");
      }
      await checkTeamMembers(tx, actor.orgId, input.members);
      await tx.teamMembership.deleteMany({ where: { teamId: team.id, orgId: actor.orgId } });
      await tx.team.update({ where: { id: team.id }, data: { name: input.name } });
      if (input.members.length) await tx.teamMembership.createMany({ data: input.members.map(member => ({ teamId: team.id, orgId: actor.orgId, ...member })) });
      await tx.auditLog.create({ data: auditData(actor, "TEAM_UPDATED", team.id, { name: input.name, members: input.members.map(m => m.userId) }) });
    });
    res.json({ success: true, data: {} });
  });
  router.delete("/teams/:id", requirePermission("teams:manage"), async (req, res) => {
    const actor = getActor(req);
    const id = z.string().parse(req.params.id);
    await adminWrite(actor, async tx => {
      const result = await tx.team.deleteMany({ where: { id, orgId: actor.orgId } });
      if (!result.count) throw new NotFoundError("Team not found");
      await tx.auditLog.create({ data: auditData(actor, "TEAM_DELETED", id) });
    });
    res.json({ success: true, data: {} });
  });
  return router;
}

async function checkTeamMembers(tx: Prisma.TransactionClient, orgId: string, members: z.infer<typeof teamInput>["members"]) {
  const ids = new Set(members.map(m => m.userId));
  if (ids.size !== members.length) throw new BadRequestError("Duplicate team member");
  const found = await tx.orgMembership.findMany({ where: { orgId, userId: { in: [...ids] }, deactivatedAt: null, user: { isActive: true } }, select: { userId: true, role: true } });
  if (found.length !== ids.size) throw new BadRequestError("Select active members of this organization");
  if (members.some(m => m.isLead && !found.some(u => u.userId === m.userId && u.role === "TEAM_LEAD"))) throw new BadRequestError("Team leaders must have the Team Lead role");
}
