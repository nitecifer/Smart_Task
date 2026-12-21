// CONTRACT for "something that can store and load projects and their members".
import type {
  CreateProjectData,
  ProjectRecord,
  UpdateProjectData,
  VisibilityScope,
} from "../types/project.types.js";

export interface IProjectRepository {
  findById(orgId: string, id: string): Promise<ProjectRecord | null>;
  list(scope: VisibilityScope, options: { includeArchived: boolean }): Promise<ProjectRecord[]>;
  create(data: CreateProjectData): Promise<ProjectRecord>;
  update(orgId: string, id: string, data: UpdateProjectData): Promise<ProjectRecord>;
  delete(id: string, actor: import("../types/user.types.js").Actor): Promise<void>;
  /** Throws ConflictError if the user is already a member. */
  addMember(orgId: string, projectId: string, userId: string): Promise<void>;
  /** Returns false if they weren't a member. */
  removeMember(orgId: string, projectId: string, userId: string): Promise<boolean>;
}
