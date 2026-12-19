// SERVICE LAYER — organizations, their members, and invites.
//
//   - Anyone signed in can create an org; they become its Admin.
//   - People join only by accepting an invite sent to their email.
//   - A person's role is per org (Admin in one, Employee in another).
//   - Everyone in an org can see who's in it; only Admins change it.
//   - There is always at least one Admin: nobody changes their own role,
//     and the last Admin can't leave.
import { inviteEmail } from "../emails/templates.js";
import type { IEmailService } from "../interfaces/IEmailService.js";
import type { InviteRecord, IOrgRepository, MemberStatus } from "../interfaces/IOrgRepository.js";
import type { IUserRepository } from "../interfaces/IUserRepository.js";
import { canManageOrg } from "../policies/access.policy.js";
import type { Actor, Role } from "../types/user.types.js";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from "../utils/AppError.js";

const ROLE_NAMES: Record<Role, string> = { ADMIN: "Admin", TEAM_LEAD: "Team Lead", MEMBER: "Employee", VIEWER: "User" };

function toInviteDTO(i: InviteRecord) {
  return { id: i.id, email: i.email, role: i.role, createdAt: i.createdAt, invitedBy: i.invitedBy, org: i.org };
}

export class OrgService {
  constructor(
    private readonly orgs: IOrgRepository,
    private readonly users: IUserRepository,
    private readonly email: IEmailService,
    private readonly clientUrl: string,
  ) {}

  // ---------- Your organizations ----------

  myOrgs(userId: string) {
    return this.orgs.listForUser(userId);
  }

  create(userId: string, name: string) {
    return this.orgs.create(name, userId);
  }

  async current(actor: Actor) {
    const org = await this.orgs.findById(actor.orgId);
    if (!org) throw new NotFoundError("Organization not found");
    return { ...org, role: actor.role, permissions: actor.permissions };
  }

  async rename(actor: Actor, name: string) {
    this.assertAdmin(actor);
    await this.orgs.rename(actor.orgId, name, actor.id);
    return this.current(actor);
  }

  async leave(actor: Actor): Promise<void> {
    if (actor.role === "ADMIN" && (await this.orgs.countAdmins(actor.orgId)) === 1) {
      throw new BadRequestError("You're the only Admin. Make someone else an Admin before you leave.");
    }
    await this.orgs.removeMember(actor.orgId, actor.id);
  }

  // ---------- Members ----------

  async members(actor: Actor, opts: { q?: string; role?: Role[]; status?: MemberStatus; page: number; pageSize: number }) {
    const [{ members, total }, roleCounts] = await Promise.all([
      this.orgs.members(actor.orgId, opts),
      this.orgs.roleCounts(actor.orgId),
    ]);
    return { members: members.map(member => ({ ...member, lastLoginAt: actor.role === "ADMIN" ? member.lastLoginAt : undefined })), total, page: opts.page, pageSize: opts.pageSize, roleCounts };
  }

  async setRole(actor: Actor, userId: string, role: Role): Promise<void> {
    this.assertAdmin(actor);
    if (userId === actor.id) throw new BadRequestError("You can't change your own role");
    if (!(await this.orgs.findMembership(actor.orgId, userId))) throw new NotFoundError("That person isn't in this organization");
    await this.orgs.setRole(actor.orgId, userId, role, actor.id);
  }

  // Deactivate = turn off this person's access to this org, keeping their
  // membership, role, projects and history, so it can be undone. It never
  // touches their account or their other organizations.
  //
  // Why not users.updateStatus (the account-wide isActive switch)? People can
  // belong to several orgs. If an Admin of one org could switch off the whole
  // account, they'd lock that person out of orgs they don't run. So an org
  // Admin's power stops at their own org: the membership's deactivatedAt.
  async updateStatus(actor: Actor, userId: string, active: boolean): Promise<void> {
    this.assertAdmin(actor);
    if (userId === actor.id) throw new BadRequestError("You can't deactivate yourself");
    if (!(await this.orgs.findMembership(actor.orgId, userId))) throw new NotFoundError("That person isn't in this organization");
    await this.orgs.setDeactivated(actor.orgId, userId, !active, actor.id);
  }

  async removeMember(actor: Actor, userId: string): Promise<void> {
    this.assertAdmin(actor);
    if (userId === actor.id) throw new BadRequestError("To remove yourself, use Leave organization");
    if (!(await this.orgs.findMembership(actor.orgId, userId))) throw new NotFoundError("That person isn't in this organization");
    await this.orgs.removeMember(actor.orgId, userId, actor.id);
  }

  // ---------- Invites (Admin side) ----------

  async listInvites(actor: Actor) {
    this.assertAdmin(actor);
    return (await this.orgs.listInvites(actor.orgId)).map(toInviteDTO);
  }

  async invite(actor: Actor, email: string, role: Role) {
    this.assertAdmin(actor);
    const existing = await this.users.findByEmail(email);
    const membership = existing ? await this.orgs.findMembership(actor.orgId, existing.id) : null;
    if (membership) {
      const message = membership.active
        ? "That person is already in this organization"
        : "That person is in this organization but deactivated. Reactivate them on the Members page instead.";
      throw new ConflictError(message, { email: message });
    }

    const invite = await this.orgs.upsertInvite({ orgId: actor.orgId, email, role, invitedById: actor.id });

    // The invite is saved either way. If the email fails (wrong SMTP settings,
    // provider down), the Admin is told and can press Resend later.
    let emailSent = true;
    try {
      await this.email.send({
        to: email,
        ...inviteEmail({
          orgName: invite.org.name,
          inviterName: invite.invitedBy.name,
          roleName: ROLE_NAMES[role],
          acceptUrl: `${this.clientUrl}/organizations`,
          signupUrl: `${this.clientUrl}/signup`,
          email,
        }),
      });
    } catch (err) {
      emailSent = false;
      console.error(`Invite email to ${email} failed:`, err instanceof Error ? err.message : err);
    }
    return { invite: toInviteDTO(invite), emailSent };
  }

  async revokeInvite(actor: Actor, inviteId: string): Promise<void> {
    this.assertAdmin(actor);
    const invite = await this.orgs.findInvite(inviteId);
    if (!invite || invite.orgId !== actor.orgId) throw new NotFoundError("Invitation not found");
    await this.orgs.deleteInvite(inviteId);
  }

  // ---------- Invites (your side) ----------

  async myInvites(userId: string) {
    const user = await this.activeUser(userId);
    return (await this.orgs.invitesForEmail(user.email)).map(toInviteDTO);
  }

  async accept(userId: string, inviteId: string) {
    const invite = await this.inviteFor(userId, inviteId);
    await this.orgs.acceptInvite(invite, userId);
    return { orgId: invite.orgId };
  }

  async decline(userId: string, inviteId: string): Promise<void> {
    const invite = await this.inviteFor(userId, inviteId);
    await this.orgs.deleteInvite(invite.id);
  }

  // An invite is yours only if it was sent to your account's email.
  // Anyone else gets "not found", so invites can't be probed.
  private async inviteFor(userId: string, inviteId: string): Promise<InviteRecord> {
    const user = await this.activeUser(userId);
    const invite = await this.orgs.findInvite(inviteId);
    if (!invite || invite.email !== user.email.toLowerCase()) throw new NotFoundError("Invitation not found");
    return invite;
  }

  private async activeUser(userId: string) {
    const user = await this.users.findById(userId);
    if (!user || !user.isActive) throw new UnauthorizedError();
    return user;
  }

  private assertAdmin(actor: Actor) {
    if (!canManageOrg(actor)) throw new ForbiddenError("Only this organization's Admins can do this");
  }
}
