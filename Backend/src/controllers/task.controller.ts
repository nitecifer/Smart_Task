// CONTROLLER LAYER — HTTP in and out for tasks, their comments, and the dashboard.
import type { Request, Response } from "express";
import type { TaskService } from "../services/task.service.js";
import type { CommentService } from "../services/comment.service.js";
import type { DashboardRepository } from "../repositories/dashboard.repository.js";
import { getActor } from "../middleware/requireAuth.js";
import {
  commentSchema,
  createTaskSchema,
  dashboardQuery,
  listTasksQuery,
  updateTaskSchema,
} from "../validators/app.validators.js";

export class TaskController {
  constructor(
    private readonly tasks: TaskService,
    private readonly comments: CommentService,
    private readonly analyticsRepository: DashboardRepository,
  ) {}

  // GET /tasks?q=&status=&priority=&projectId=&dueBefore=&dueAfter=&page=&pageSize=
  list = async (req: Request, res: Response) => {
    const result = await this.tasks.list(getActor(req), listTasksQuery.parse(req.query));
    res.json({ success: true, data: result });
  };

  // POST /tasks  { title, description?, status?, priority?, dueDate?, projectId?, assigneeId? }
  create = async (req: Request, res: Response) => {
    const task = await this.tasks.create(getActor(req), createTaskSchema.parse(req.body));
    res.status(201).json({ success: true, data: { task } });
  };

  // GET /tasks/:id
  get = async (req: Request<{ id: string }>, res: Response) => {
    const task = await this.tasks.get(getActor(req), req.params.id);
    res.json({ success: true, data: { task } });
  };

  // PATCH /tasks/:id
  update = async (req: Request<{ id: string }>, res: Response) => {
    const { expectedUpdatedAt, ...changes } = updateTaskSchema.parse(req.body);
    const task = await this.tasks.update(getActor(req), req.params.id, changes, expectedUpdatedAt ? new Date(expectedUpdatedAt) : undefined);
    res.json({ success: true, data: { task } });
  };

  // DELETE /tasks/:id
  delete = async (req: Request<{ id: string }>, res: Response) => {
    await this.tasks.delete(getActor(req), req.params.id);
    res.json({ success: true, message: "Task deleted" });
  };

  // GET /tasks/:id/comments
  listComments = async (req: Request<{ id: string }>, res: Response) => {
    const comments = await this.comments.list(getActor(req), req.params.id);
    res.json({ success: true, data: { comments } });
  };

  // POST /tasks/:id/comments  { body }
  addComment = async (req: Request<{ id: string }>, res: Response) => {
    const { body, parentId } = commentSchema.parse(req.body);
    const comment = await this.comments.create(getActor(req), req.params.id, body, parentId);
    res.status(201).json({ success: true, data: { comment } });
  };

  // PATCH /comments/:id  { body }
  updateComment = async (req: Request<{ id: string }>, res: Response) => {
    const { body, expectedUpdatedAt } = commentSchema.parse(req.body);
    const comment = await this.comments.update(getActor(req), req.params.id, body, expectedUpdatedAt ? new Date(expectedUpdatedAt) : undefined);
    res.json({ success: true, data: { comment } });
  };

  // DELETE /comments/:id
  deleteComment = async (req: Request<{ id: string }>, res: Response) => {
    await this.comments.delete(getActor(req), req.params.id);
    res.json({ success: true, message: "Comment deleted" });
  };

  // GET /dashboard
  dashboard = async (req: Request, res: Response) => {
    const data = await this.tasks.dashboard(getActor(req));
    res.json({ success: true, data });
  };

  analytics = async (req: Request, res: Response) => {
    const data = await this.analyticsRepository.read(getActor(req), dashboardQuery.parse(req.query));
    res.json({ success: true, data });
  };
}
