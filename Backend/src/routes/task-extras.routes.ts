import { Router, type RequestHandler, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { getActor } from "../middleware/requireAuth.js";
import { requirePermission } from "../middleware/requirePermission.js";
import { canEditTask, canComment } from "../policies/access.policy.js";
import { hasPermission } from "../policies/permissions.js";
import { taskContext, type TaskService } from "../services/task.service.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../utils/AppError.js";

const MAX_ATTACHMENT = 512 * 1024;
const attachmentSelect = { id: true, name: true, size: true, uploaderId: true, createdAt: true };
const id = (req: Request, key: string) => z.string().parse(req.params[key]);

export function createTaskExtrasRouter(tasks: TaskService, guards: RequestHandler[]) {
  const router = Router();
  async function load(req: Request) {
    const actor = getActor(req);
    const task = await tasks.loadVisible(actor, id(req, "taskId"));
    return { actor, task, context: taskContext(task) };
  }
  async function editable(req: Request) {
    const context = await load(req);
    if (context.task.project?.archived || !canEditTask(context.actor, context.context)) throw new ForbiddenError("You cannot edit this task");
    return context;
  }
  router.get("/:taskId/extras", ...guards, requirePermission("tasks:read"), async (req, res) => {
    const { actor, task, context } = await load(req);
    const [checklist, attachments] = await Promise.all([
      prisma.taskChecklistItem.findMany({ where: { taskId: task.id }, orderBy: { createdAt: "asc" }, take: 100 }),
      prisma.taskAttachment.findMany({ where: { taskId: task.id }, select: attachmentSelect, orderBy: { createdAt: "desc" }, take: 20 }),
    ]);
    const writable = !task.project?.archived;
    res.json({ success: true, data: { checklist, attachments: attachments.map(a => ({ ...a, canDelete: writable && hasPermission(actor, "tasks:attach") && (a.uploaderId === actor.id || canEditTask(actor, context)) })), canChecklist: writable && hasPermission(actor, "tasks:checklist") && canEditTask(actor, context), canAttach: writable && hasPermission(actor, "tasks:attach") && canComment(actor, context) } });
  });
  router.post("/:taskId/checklist", ...guards, requirePermission("tasks:checklist"), async (req, res) => {
    const { task } = await editable(req);
    const { title } = z.object({ title: z.string().trim().min(1).max(200) }).parse(req.body);
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Task" WHERE "id" = ${task.id} FOR UPDATE`;
      if (await tx.taskChecklistItem.count({ where: { taskId: task.id } }) >= 100) throw new BadRequestError("Maximum 100 checklist items per task");
      await tx.taskChecklistItem.create({ data: { taskId: task.id, title } });
    });
    res.status(201).json({ success: true, data: {} });
  });
  router.patch("/:taskId/checklist/:itemId", ...guards, requirePermission("tasks:checklist"), async (req, res) => {
    const { task } = await editable(req);
    const data = z.object({ done: z.boolean() }).parse(req.body);
    const result = await prisma.taskChecklistItem.updateMany({ where: { id: id(req, "itemId"), taskId: task.id }, data });
    if (!result.count) throw new NotFoundError("Checklist item not found");
    res.json({ success: true, data: {} });
  });
  router.delete("/:taskId/checklist/:itemId", ...guards, requirePermission("tasks:checklist"), async (req, res) => {
    const { task } = await editable(req);
    const result = await prisma.taskChecklistItem.deleteMany({ where: { id: id(req, "itemId"), taskId: task.id } });
    if (!result.count) throw new NotFoundError("Checklist item not found");
    res.json({ success: true, data: {} });
  });
  router.post("/:taskId/attachments", ...guards, requirePermission("tasks:attach"), async (req, res) => {
    const { actor, task, context } = await load(req);
    if (task.project?.archived || !canComment(actor, context)) throw new ForbiddenError();
    const input = z.object({ name: z.string().trim().min(1).max(150).regex(/^[\p{L}\p{N} _.-]+\.(pdf|png|jpg|jpeg|txt|csv)$/iu), content: z.string().min(4).max(Math.ceil(MAX_ATTACHMENT / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/) }).parse(req.body);
    const content = Buffer.from(input.content, "base64");
    if (!content.length || content.length > MAX_ATTACHMENT || content.toString("base64") !== input.content) throw new BadRequestError("Invalid or oversized attachment");
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Task" WHERE "id" = ${task.id} FOR UPDATE`;
      if (await tx.taskAttachment.count({ where: { taskId: task.id } }) >= 20) throw new BadRequestError("Maximum 20 attachments per task");
      await tx.taskAttachment.create({ data: { taskId: task.id, uploaderId: actor.id, name: input.name, size: content.length, content } });
    });
    res.status(201).json({ success: true, data: {} });
  });
  router.get("/:taskId/attachments/:attachmentId", ...guards, requirePermission("tasks:read"), async (req, res) => {
    const { task } = await load(req);
    const attachment = await prisma.taskAttachment.findFirst({ where: { id: id(req, "attachmentId"), taskId: task.id } });
    if (!attachment) throw new NotFoundError("Attachment not found");
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ success: true, data: { name: attachment.name, content: Buffer.from(attachment.content).toString("base64") } });
  });
  router.delete("/:taskId/attachments/:attachmentId", ...guards, requirePermission("tasks:attach"), async (req, res) => {
    const { actor, task, context } = await load(req);
    if (task.project?.archived) throw new ForbiddenError();
    const result = await prisma.taskAttachment.deleteMany({ where: { id: id(req, "attachmentId"), taskId: task.id, ...(canEditTask(actor, context) ? {} : { uploaderId: actor.id }) } });
    if (!result.count) throw new NotFoundError("Attachment not found");
    res.json({ success: true, data: {} });
  });
  return router;
}
