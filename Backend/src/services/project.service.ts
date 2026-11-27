// SERVICE LAYER — business rules for projects and their members.
// Every method starts by asking the access policy whether the actor may do it.
import type { IProjectRepository } from "../interfaces/IProjectRepository.js";
import type { ITaskRepository } from "../interfaces/ITaskRepository.js";
import type { IUserRepository } from "../interfaces/IUserRepository.js";
import {
  canAssignTasks,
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

export interface CreateProjectInput {
  name: string;
  description?: string | null;
  color?: string | null;
}

export function projectContext(p: ProjectRecord): ProjectAccessContext {
  return { ownerId: p.ownerId, memberIds: p.members.map((m) => m.user.id) };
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
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    owner: p.owner,
    members: p.members.map((m) => ({ ...m.user, addedAt: m.createdAt })),
    can: {
      edit: canEditProject(actor, ctx),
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
  ) {}

  async list(actor: Actor, includeArchived: boolean) {
    const projects = await this.projects.list(visibilityScope(actor), { includeArchived });
    return projects.map((p) => toProjectDTO(p, actor));
  }

  async get(actor: Actor, id: string) {
    return toProjectDTO(await this.loadVisible(actor, id), actor);
  }

  async create(actor: Actor, input: CreateProjectInput) {
    if (!canCreateProject(actor)) {
      throw new ForbiddenError("Viewers can't create projects");
    }
    const project = await this.projects.create({ ...input, ownerId: actor.id });
    return toProjectDTO(project, actor);
  }

  async update(actor: Actor, id: string, input: UpdateProjectData) {
    const project = await this.loadVisible(actor, id);
    if (!canEditProject(actor, projectContext(project))) {
      throw new ForbiddenError("Only the project owner or an Admin can change this project");
    }
    return toProjectDTO(await this.projects.update(id, input), actor);
  }

  async delete(actor: Actor, id: string): Promise<void> {
    const project = await this.loadVisible(actor, id);
    if (!canDeleteProject(actor, projectContext(project))) {
      throw new ForbiddenError("Only the project owner or an Admin can delete this project");
    }
    await this.projects.delete(id);
  }

  async addMember(actor: Actor, id: string, email: string) {
    const project = await this.loadVisible(actor, id);
    if (!canManageMembers(actor, projectContext(project))) {
      throw new ForbiddenError("Only the project's Team Lead or an Admin can add members");
    }

    const user = await this.users.findByEmail(email);
    if (!user || !user.isActive) {
      throw new NotFoundError("No active account uses that email");
    }
    if (user.id === project.ownerId) {
      throw new BadRequestError("The owner is already part of this project");
    }

    await this.projects.addMember(id, user.id);
    return this.get(actor, id);
  }

  async removeMember(actor: Actor, id: string, userId: string) {
    const project = await this.loadVisible(actor, id);
    if (!canManageMembers(actor, projectContext(project))) {
      throw new ForbiddenError("Only the project's Team Lead or an Admin can remove members");
    }

    const removed = await this.projects.removeMember(id, userId);
    if (!removed) {
      throw new NotFoundError("That person isn't a member of this project");
    }
    // Someone who left the project shouldn't keep seeing its tasks through an assignment.
    await this.tasks.unassignInProject(id, userId);
    return this.get(actor, id);
  }

  // Loads a project, answering 404 both when it doesn't exist and when the
  // actor isn't allowed to see it, so nobody can probe for other people's projects.
  private async loadVisible(actor: Actor, id: string): Promise<ProjectRecord> {
    const project = await this.projects.findById(id);
    if (!project || !canViewProject(actor, projectContext(project))) {
      throw new NotFoundError("Project not found");
    }
    return project;
  }
}
