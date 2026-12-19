// REPOSITORY LAYER — reads and writes task comments.
import { Prisma, type PrismaClient } from "@prisma/client";
import type { ICommentRepository } from "../interfaces/ICommentRepository.js";
import type { CommentRecord } from "../types/project.types.js";
import { userSummarySelect } from "./selects.js";
import { notify } from "./notification.repository.js";
import { ConflictError } from "../utils/AppError.js";

const commentInclude = { author: { select: userSummarySelect } } satisfies Prisma.CommentInclude;

export class PrismaCommentRepository implements ICommentRepository {
  constructor(private readonly db: PrismaClient) {}

  findById(id: string): Promise<CommentRecord | null> {
    return this.db.comment.findUnique({ where: { id }, include: commentInclude });
  }

  listByTask(taskId: string): Promise<CommentRecord[]> {
    return this.db.comment.findMany({ where: { taskId }, include: commentInclude, orderBy: { createdAt: "asc" } });
  }

  create(data: { taskId: string; userId: string; body: string; parentId?: string }): Promise<CommentRecord> {
    return this.db.$transaction(async tx => {
      const comment = await tx.comment.create({ data, include: commentInclude });
      const emails = [...new Set(Array.from(data.body.matchAll(/(?:^|\s)@([\w.+%-]+@[\w.-]+\.[a-z]{2,})\b/gi), match => match[1].toLowerCase()))].slice(0, 10);
      if (!emails.length && !data.parentId) return comment;
      const task = await tx.task.findUniqueOrThrow({ where: { id: data.taskId }, select: { orgId: true } });
      const people = await tx.user.findMany({ where: { email: { in: emails }, id: { not: data.userId }, orgMemberships: { some: { orgId: task.orgId, deactivatedAt: null } } }, select: { id: true } });
      const recipients = new Set(people.map(person => person.id));
      const parent = data.parentId && await tx.comment.findUnique({ where: { id: data.parentId }, select: { userId: true } });
      if (parent && parent.userId !== data.userId) recipients.add(parent.userId);
      for (const userId of recipients) await notify(tx, { orgId: task.orgId, userId, taskId: data.taskId, category: "MENTION", message: "You were mentioned or received a reply on a task", dedupeKey: `comment:${comment.id}` });
      return comment;
    });
  }

  async update(id: string, body: string, expectedUpdatedAt: Date): Promise<CommentRecord> {
    try {
      return await this.db.comment.update({ where: { id, updatedAt: expectedUpdatedAt }, data: { body }, include: commentInclude });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") throw new ConflictError("This comment changed. Refresh before saving again.");
      throw error;
    }
  }

  async delete(id: string): Promise<void> {
    await this.db.comment.delete({ where: { id } });
  }
}
