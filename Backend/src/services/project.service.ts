// SERVICE LAYER — business rules for projects and their members.
// Every method starts by asking the access policy whether the actor may do it.
import type { IOrgRepository } from "../interfaces/IOrgRepository.js";
import type { IProjectRepository } from "../interfaces/IProjectRepository.js";
import type { ITaskRepository } from "../interfaces/ITaskRepository.js";
import type { IUserRepository } from "../interfaces/IUserRepository.js";
import {
  canAssignTasks,
  canArchiveProject,
  canCreateProject,
  canCreateTaskIn,
  canDeleteProject,
  canEditProject,
  canManageMembers,
  canViewProject,
  visibilityScope,
  type ProjectAccessContext,
} from "../policies/access.policy.js";
import type { ProjectRecord, UpdateProjectData } from "../types/project.types.js";
import type { Actor } from "../types/user.types.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../utils/AppError.js";
import { projectAssignedEmail } from "../emails/templates.js";
import { prisma } from "../lib/prisma.js";
import { notify } from "../repositories/notification.repository.js";
import type { IEmailService } from "../interfaces/IEmailService.js";

// How the "you were added" emails went: shown to the person who assigned.
export interface EmailReport {
  sent: number;
  failed: string[]; // names of people whose email couldn't be sent
}

export interface CreateProjectInput {
  name: string;
  description?: string | null;
  color?: string | null;
  memberIds?: string[];
  startDate?: Date | null;
  deadline?: Date | null;
  isPrivate?: boolean;
}

export function projectContext(p: ProjectRecord): ProjectAccessContext {
  return { ownerId: p.ownerId, memberIds: p.members.map((m) => m.user.id), isPrivate: p.isPrivate };
}

// What the API sends back: the project plus what THIS actor may do with it,
// so the frontend shows exactly the buttons the API will accept.
export function toProjectDTO(p: ProjectRecord, actor: Actor) {
  const ctx = projectContext(p);
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    color: p.color,
    archived: p.archived,
    isPrivate: p.isPrivate,
    workflow: p.workflow,
    startDate: p.startDate,
    deadline: p.deadline,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    owner: p.owner,
    members: p.members.map((m) => ({ ...m.user, addedAt: m.createdAt })),
    can: {
      edit: canEditProject(actor, ctx),
      archive: canArchiveProject(actor, ctx),
      delete: canDeleteProject(actor, ctx),
      manageMembers: canManageMembers(actor, ctx),
      createTask: !p.archived && canCreateTaskIn(actor, ctx),
      assignTasks: canAssignTasks(actor, ctx),
    },
  };
}

export class ProjectService {
  constructor(
    private readonly projects: IProjectRepository,
    private readonly users: IUserRepository,
    private readonly tasks: ITaskRepository,
    private readonly orgs: IOrgRepository,
    private readonly email: IEmailService,
    private readonly clientUrl: string,
  ) {}

  // Emails each newly assigned person about the project. One separate email
  // per person, addressed ONLY to them (no CC/BCC), so nobody else receives it
  // and nobody sees who else was added. A failed email never undoes the
  // assignment; it's reported back instead.
  private async notifyAssigned(actor: Actor, project: ProjectRecord, userIds: string[]): Promise<EmailReport> {
    const people = project.members.map((m) => m.user).filter((u) =>
      userIds.includes(u.id) && u.active && u.permissions?.includes("projects:read"),
    );
    if (people.length === 0) return { sent: 0, failed: [] };
    const [assigner, org] = await Promise.all([this.users.findById(actor.id), this.orgs.findById(actor.orgId)]);
    const results = await Promise.allSettled(
      people.map(async (person) => {
        const preferences = await prisma.notificationPreference.findUnique({ where: { userId: person.id } });
        await notify(prisma, { orgId: actor.orgId, userId: person.id, projectId: project.id, category: "PROJECT", message: "You were added to a project", dedupeKey: `project:${project.id}:${project.members.find(member => member.user.id === person.id)?.createdAt.getTime()}`, emailAttemptedAt: new Date() });
        if (preferences && (!preferences.email || preferences.muted.includes("PROJECT"))) return false;
        await this.email.send({
          to: person.email,
          ...projectAssignedEmail({
            name: person.name,
            email: person.email,
            projectName: project.name,
            description: project.description,
            orgName: org?.name ?? "your organization",
            assignerName: assigner?.name ?? "Someone",
            projectUrl: `${this.clientUrl}/projects/${project.id}`,
          }),
        });
        return true;
      }),
    );
    const failed: string[] = [];
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        failed.push(people[i].name);
        console.error(`Project email to ${people[i].email} failed:`, r.reason instanceof Error ? r.reason.message : r.reason);
      }
    });
    return { sent: results.filter(result => result.status === "fulfilled" && result.value).length, failed };
  }

  async list(actor: Actor, includeArchived: boolean) {
    const projects = await this.projects.list(visibilityScope(actor), { includeArchived });
    return projects.map((p) => toProjectDTO(p, actor));
  }

  async get(actor: Actor, id: string) {
    return toProjectDTO(await this.loadVisible(actor, id), actor);
  }

  async create(actor: Actor, input: CreateProjectInput) {
    if (!canCreateProject(actor)) {
      throw new ForbiddenError("You do not have permission to create projects");
    }
    // "Assign to": the creator owns it; these people are added as members.
    // Same rule as adding members later: Admins and Team Leads only.
    const memberIds = [...new Set(input.memberIds ?? [])].filter((id) => id !== actor.id);
    if (memberIds.length > 0) {
      if (!canManageMembers(actor, { ownerId: actor.id, memberIds: [] })) {
        throw new ForbiddenError("Only Team Leads and Admins can assign people to a project");
      }
      const active = new Set(await this.orgs.activeMemberIds(actor.orgId, memberIds));
      if (memberIds.some((id) => !active.has(id))) {
        throw new BadRequestError("Some of those people aren't active in this organization", {
          memberIds: "Some of those people aren't active in this organization",
        });
      }
    }
    if (input.startDate && input.deadline && input.startDate > input.deadline) {
      throw new BadRequestError("Deadline must be on or after the start date");
    }
    const project = await this.projects.create({ ...input, isPrivate: actor.role === "VIEWER" || input.isPrivate === true, memberIds, ownerId: actor.id, orgId: actor.orgId });
    const emails = await this.notifyAssigned(actor, project, memberIds);
    return { project: toProjectDTO(project, actor), emails };
  }

  async update(actor: Actor, id: string, input: UpdateProjectData) {
    const project = await this.loadVisible(actor, id);
    const { archived, ...details } = input;
    if ((archived !== undefined && !canArchiveProject(actor, projectContext(project))) ||
        (Object.keys(details).length > 0 && !canEditProject(actor, projectContext(project)))) {
      throw new ForbiddenError("Only the project owner or an Admin can change this project");
    }
    const start = input.startDate === undefined ? project.startDate : input.startDate;
    const deadline = input.deadline === undefined ? project.deadline : input.deadline;
    if (start && deadline && start > deadline) {
      throw new BadRequestError("Deadline must be on or after the start date");
    }
    return toProjectDTO(await this.projects.update(actor.orgId, id, input), actor);
  }

  async delete(actor: Actor, id: string): Promise<void> {
    const project = await this.loadVisible(actor, id);
    if (!canDeleteProject(actor, projectContext(project))) {
      throw new ForbiddenError("Only the project owner or an Admin can delete this project");
    }
    await this.projects.delete(id, actor);
  }

  async addMember(actor: Actor, id: string, email: string) {
    const project = await this.loadVisible(actor, id);
    if (!canManageMembers(actor, projectContext(project))) {
      throw new ForbiddenError("Only the project's Team Lead or an Admin can add members");
    }

    // Only people already in this organization can be added to its projects.
    const user = await this.users.findByEmail(email);
    const membership = user ? await this.orgs.findMembership(actor.orgId, user.id) : null;
    if (!user || !user.isActive || !membership?.active) {
      throw new NotFoundError("Nobody in this organization uses that email. Invite them to the organization first.");
    }
    if (user.id === project.ownerId) {
      throw new BadRequestError("The owner is already part of this project");
    }

    await this.projects.addMember(actor.orgId, id, user.id);
    const updated = await this.loadVisible(actor, id);
    const emails = await this.notifyAssigned(actor, updated, [user.id]);
    return { project: toProjectDTO(updated, actor), emails };
  }

  async removeMember(actor: Actor, id: string, userId: string) {
    const project = await this.loadVisible(actor, id);
    if (!canManageMembers(actor, projectContext(project))) {
      throw new ForbiddenError("Only the project's Team Lead or an Admin can remove members");
    }

    const removed = await this.projects.removeMember(actor.orgId, id, userId);
    if (!removed) {
      throw new NotFoundError("That person isn't a member of this project");
    }
    // Someone who left the project shouldn't keep seeing its tasks through an assignment.
    await this.tasks.unassignInProject(actor.orgId, id, userId);
    return this.get(actor, id);
  }

  // Loads a project, answering 404 both when it doesn't exist and when the
  // actor isn't allowed to see it, so nobody can probe for other people's projects.
  private async loadVisible(actor: Actor, id: string): Promise<ProjectRecord> {
    const project = await this.projects.findById(actor.orgId, id);
    if (!project || !canViewProject(actor, projectContext(project))) {
      throw new NotFoundError("Project not found");
    }
    return project;
  }
}
