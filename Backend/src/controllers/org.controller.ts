// CONTROLLER LAYER — HTTP in and out for organizations, members and invites.
import type { Request, Response } from "express";
import type { OrgService } from "../services/org.service.js";
import { getActor } from "../middleware/requireAuth.js";
import { UnauthorizedError } from "../utils/AppError.js";
import { inviteSchema, membersQuery, memberStatusSchema, orgNameSchema, setRoleSchema } from "../validators/app.validators.js";
import { recordAudit } from "../repositories/audit.repository.js";

function userId(req: Request): string {
  if (!req.userId) throw new UnauthorizedError();
  return req.userId;
}

export class OrgController {
  constructor(private readonly orgs: OrgService) {}

  // GET /orgs — organizations you belong to, with your role in each
  list = async (req: Request, res: Response) => {
    res.json({ success: true, data: { orgs: await this.orgs.myOrgs(userId(req)) } });
  };

  // POST /orgs { name } — you become its Admin
  create = async (req: Request, res: Response) => {
    const { name } = orgNameSchema.parse(req.body);
    res.status(201).json({ success: true, data: { org: await this.orgs.create(userId(req), name) } });
  };

  // GET /org — the organization chosen by X-Org-Id
  current = async (req: Request, res: Response) => {
    res.json({ success: true, data: { org: await this.orgs.current(getActor(req)) } });
  };

  // PATCH /org { name }
  rename = async (req: Request, res: Response) => {
    const { name } = orgNameSchema.parse(req.body);
    res.json({ success: true, data: { org: await this.orgs.rename(getActor(req), name) } });
  };

  // POST /org/leave
  leave = async (req: Request, res: Response) => {
    await this.orgs.leave(getActor(req));
    res.json({ success: true, message: "You left the organization" });
  };

  // GET /org/members?q=&page=&pageSize=
  members = async (req: Request, res: Response) => {
    const result = await this.orgs.members(getActor(req), membersQuery.parse(req.query));
    res.json({ success: true, data: result });
  };

  // PATCH /org/members/:userId/role { role }
  setRole = async (req: Request<{ userId: string }>, res: Response) => {
    const { role } = setRoleSchema.parse(req.body);
    await this.orgs.setRole(getActor(req), req.params.userId, role);
    res.json({ success: true, message: "Role updated" });
  };

  // PATCH /org/members/:userId/status { active }
  updateStatus = async (req: Request<{ userId: string }>, res: Response) => {
    const { active } = memberStatusSchema.parse(req.body);
    await this.orgs.updateStatus(getActor(req), req.params.userId, active);
    res.json({ success: true, message: active ? "Access turned back on" : "Access turned off" });
  };

  // DELETE /org/members/:userId
  removeMember = async (req: Request<{ userId: string }>, res: Response) => {
    await this.orgs.removeMember(getActor(req), req.params.userId);
    res.json({ success: true, message: "Removed from the organization" });
  };

  // GET /org/invites
  listInvites = async (req: Request, res: Response) => {
    res.json({ success: true, data: { invites: await this.orgs.listInvites(getActor(req)) } });
  };

  // POST /org/invites { email, role }
  invite = async (req: Request, res: Response) => {
    const { email, role } = inviteSchema.parse(req.body);
    const { invite: created, emailSent } = await this.orgs.invite(getActor(req), email, role);
    await recordAudit(getActor(req), "USER_INVITED", created.id, { role });
    res.status(201).json({
      success: true,
      data: { invite: created, emailSent },
      message: emailSent ? `Invitation sent to ${email}` : `Invitation saved, but the email to ${email} couldn't be sent`,
    });
  };

  // DELETE /org/invites/:id
  revokeInvite = async (req: Request<{ id: string }>, res: Response) => {
    await this.orgs.revokeInvite(getActor(req), req.params.id);
    await recordAudit(getActor(req), "INVITE_REVOKED", req.params.id);
    res.json({ success: true, message: "Invitation cancelled" });
  };

  // GET /invites — invitations sent to your email
  myInvites = async (req: Request, res: Response) => {
    res.json({ success: true, data: { invites: await this.orgs.myInvites(userId(req)) } });
  };

  // POST /invites/:id/accept
  accept = async (req: Request<{ id: string }>, res: Response) => {
    res.json({ success: true, data: await this.orgs.accept(userId(req), req.params.id) });
  };

  // POST /invites/:id/decline
  decline = async (req: Request<{ id: string }>, res: Response) => {
    await this.orgs.decline(userId(req), req.params.id);
    res.json({ success: true, message: "Invitation declined" });
  };
}
