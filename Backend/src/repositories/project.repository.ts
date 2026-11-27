// REPOSITORY LAYER — reads and writes projects and their member lists.
import { Prisma, type PrismaClient } from "@prisma/client";
import type { IProjectRepository } from "../interfaces/IProjectRepository.js";
import type {
  CreateProjectData,
  ProjectRecord,
  UpdateProjectData,
  VisibilityScope,
} from "../types/project.types.js";
import { ConflictError } from "../utils/AppError.js";
import { projectVisibilityWhere, userSummarySelect } from "./selects.js";

const projectInclude = {
  owner: { select: userSummarySelect },
  members: {
    select: { createdAt: true, user: { select: userSummarySelect } },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.ProjectInclude;

export class PrismaProjectRepository implements IProjectRepository {
  constructor(private readonly db: PrismaClient) {}

  findById(id: string): Promise<ProjectRecord | null> {
    return this.db.project.findUnique({ where: { id }, include: projectInclude });
  }

  list(scope: VisibilityScope, { includeArchived }: { includeArchived: boolean }): Promise<ProjectRecord[]> {
    return this.db.project.findMany({
      where: { AND: [projectVisibilityWhere(scope), includeArchived ? {} : { archived: false }] },
      include: projectInclude,
      orderBy: { createdAt: "desc" },
    });
  }

  create(data: CreateProjectData): Promise<ProjectRecord> {
    return this.db.project.create({ data, include: projectInclude });
  }

  update(id: string, data: UpdateProjectData): Promise<ProjectRecord> {
    return this.db.project.update({ where: { id }, data, include: projectInclude });
  }

  async delete(id: string): Promise<void> {
    await this.db.project.delete({ where: { id } }); // members, tasks and comments cascade
  }

  async addMember(projectId: string, userId: string): Promise<void> {
    try {
      await this.db.projectMember.create({ data: { projectId, userId } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictError("This person is already a member of the project");
      }
      throw err;
    }
  }

  async removeMember(projectId: string, userId: string): Promise<boolean> {
    const { count } = await this.db.projectMember.deleteMany({ where: { projectId, userId } });
    return count > 0;
  }
}
