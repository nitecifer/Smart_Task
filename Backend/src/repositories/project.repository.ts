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
import { personSelect, projectVisibilityWhere, toPerson } from "./selects.js";
import type { Actor } from "../types/user.types.js";
import { auditData } from "./audit.repository.js";

const projectInclude = {
  owner: { select: personSelect },
  members: {
    select: { createdAt: true, user: { select: personSelect } },
    orderBy: { createdAt: "asc" },
  },
} satisfies Prisma.ProjectInclude;

type ProjectRow = Prisma.ProjectGetPayload<{ include: typeof projectInclude }>;

// People are shown with their role in THIS project's organization.
function toRecord(row: ProjectRow): ProjectRecord {
  return {
    ...row,
    owner: toPerson(row.owner, row.orgId),
    members: row.members.map((m) => ({ createdAt: m.createdAt, user: toPerson(m.user, row.orgId) })),
  };
}

export class PrismaProjectRepository implements IProjectRepository {
  constructor(private readonly db: PrismaClient) {}

  async findById(orgId: string, id: string): Promise<ProjectRecord | null> {
    const row = await this.db.project.findUnique({ where: { id, orgId }, include: projectInclude });
    return row ? toRecord(row) : null;
  }

  async list(scope: VisibilityScope, { includeArchived }: { includeArchived: boolean }): Promise<ProjectRecord[]> {
    const rows = await this.db.project.findMany({
      where: { AND: [projectVisibilityWhere(scope), includeArchived ? {} : { archived: false }] },
      include: projectInclude,
      orderBy: { createdAt: "desc" },
    });
    return rows.map(toRecord);
  }

  // The project and its first members are saved together (all or nothing).
  async create({ memberIds = [], ...data }: CreateProjectData): Promise<ProjectRecord> {
    return toRecord(
      await this.db.project.create({
        data: { ...data, members: { create: memberIds.map((userId) => ({ userId })) } },
        include: projectInclude,
      }),
    );
  }

  async update(orgId: string, id: string, data: UpdateProjectData): Promise<ProjectRecord> {
    return toRecord(await this.db.project.update({ where: { id, orgId }, data, include: projectInclude }));
  }

  async delete(id: string, actor: Actor): Promise<void> {
    await this.db.$transaction([
      this.db.project.delete({ where: { id, orgId: actor.orgId } }),
      this.db.auditLog.create({ data: auditData(actor, "PROJECT_DELETED", id) }),
    ]);
  }

  async addMember(orgId: string, projectId: string, userId: string): Promise<void> {
    try {
      await this.db.project.update({ where: { id: projectId, orgId }, data: { members: { create: { userId } } } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictError("This person is already a member of the project");
      }
      throw err;
    }
  }

  async removeMember(orgId: string, projectId: string, userId: string): Promise<boolean> {
    const { count } = await this.db.projectMember.deleteMany({ where: { projectId, userId, project: { orgId } } });
    return count > 0;
  }
}
