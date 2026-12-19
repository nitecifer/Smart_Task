// SERVICE LAYER — business rules for task comments.
import type { ICommentRepository } from "../interfaces/ICommentRepository.js";
import {
  canComment,
  canDeleteComment,
  canEditComment,
  type TaskAccessContext,
} from "../policies/access.policy.js";
import type { CommentRecord } from "../types/project.types.js";
import type { Actor } from "../types/user.types.js";
import { ForbiddenError, NotFoundError } from "../utils/AppError.js";
import { taskContext, type TaskService } from "./task.service.js";

function toCommentDTO(c: CommentRecord, actor: Actor, task: TaskAccessContext) {
  return {
    id: c.id,
    body: c.body,
    parentId: c.parentId,
    taskId: c.taskId,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    author: c.author,
    can: {
      edit: canEditComment(actor, c),
      delete: canDeleteComment(actor, c, task),
    },
  };
}

export class CommentService {
  constructor(
    private readonly comments: ICommentRepository,
    private readonly tasks: TaskService, // reuses its "can this actor see the task?" check
  ) {}

  async list(actor: Actor, taskId: string) {
    const task = await this.tasks.loadVisible(actor, taskId);
    const ctx = taskContext(task);
    const comments = await this.comments.listByTask(taskId);
    return comments.map((c) => toCommentDTO(c, actor, ctx));
  }

  async create(actor: Actor, taskId: string, body: string, parentId?: string) {
    const task = await this.tasks.loadVisible(actor, taskId);
    const ctx = taskContext(task);
    if (!canComment(actor, ctx)) {
      throw new ForbiddenError("You don't have permission to add comments to this task");
    }
    if (parentId && (await this.comments.findById(parentId))?.taskId !== taskId) throw new NotFoundError("Parent comment not found");
    const comment = await this.comments.create({ taskId, userId: actor.id, body, parentId });
    return toCommentDTO(comment, actor, ctx);
  }

  async update(actor: Actor, id: string, body: string, expectedUpdatedAt?: Date) {
    const { comment, ctx } = await this.loadVisible(actor, id);
    if (!canEditComment(actor, comment)) {
      throw new ForbiddenError("You can only edit your own comments");
    }
    return toCommentDTO(await this.comments.update(id, body, expectedUpdatedAt ?? comment.updatedAt), actor, ctx);
  }

  async delete(actor: Actor, id: string): Promise<void> {
    const { comment, ctx } = await this.loadVisible(actor, id);
    if (!canDeleteComment(actor, comment, ctx)) {
      throw new ForbiddenError("You can only delete your own comments");
    }
    await this.comments.delete(id);
  }

  // A comment is visible exactly when its task is.
  private async loadVisible(actor: Actor, id: string) {
    const comment = await this.comments.findById(id);
    if (!comment) throw new NotFoundError("Comment not found");
    try {
      const task = await this.tasks.loadVisible(actor, comment.taskId);
      return { comment, ctx: taskContext(task) };
    } catch (err) {
      if (err instanceof NotFoundError) throw new NotFoundError("Comment not found");
      throw err;
    }
  }
}
