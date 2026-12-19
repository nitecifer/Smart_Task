// CONTRACT for "something that can store and load task comments".
import type { CommentRecord } from "../types/project.types.js";

export interface ICommentRepository {
  findById(id: string): Promise<CommentRecord | null>;
  listByTask(taskId: string): Promise<CommentRecord[]>;
  create(data: { taskId: string; userId: string; body: string; parentId?: string }): Promise<CommentRecord>;
  update(id: string, body: string, expectedUpdatedAt: Date): Promise<CommentRecord>;
  delete(id: string): Promise<void>;
}
