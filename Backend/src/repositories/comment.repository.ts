// REPOSITORY LAYER — reads and writes task comments.
import type { Prisma, PrismaClient } from "@prisma/client";
import type { ICommentRepository } from "../interfaces/ICommentRepository.js";
import type { CommentRecord } from "../types/project.types.js";
import { userSummarySelect } from "./selects.js";

const commentInclude = { author: { select: userSummarySelect } } satisfies Prisma.CommentInclude;

export class PrismaCommentRepository implements ICommentRepository {
  constructor(private readonly db: PrismaClient) {}

  findById(id: string): Promise<CommentRecord | null> {
    return this.db.comment.findUnique({ where: { id }, include: commentInclude });
  }

  listByTask(taskId: string): Promise<CommentRecord[]> {
    return this.db.comment.findMany({ where: { taskId }, include: commentInclude, orderBy: { createdAt: "asc" } });
  }

  create(data: { taskId: string; userId: string; body: string }): Promise<CommentRecord> {
    return this.db.comment.create({ data, include: commentInclude });
  }

  update(id: string, body: string): Promise<CommentRecord> {
    return this.db.comment.update({ where: { id }, data: { body }, include: commentInclude });
  }

  async delete(id: string): Promise<void> {
    await this.db.comment.delete({ where: { id } });
  }
}
