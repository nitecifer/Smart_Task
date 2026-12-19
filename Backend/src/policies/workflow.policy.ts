import type { Prisma, TaskStatus } from "@prisma/client";
import { z } from "zod";
import { ConflictError } from "../utils/AppError.js";

export const statuses = ["TODO", "IN_PROGRESS", "COMPLETED"] as const;
const status = z.enum(statuses);
const label = z.string().trim().min(1).max(40);
export const workflowSchema = z.object({
  labels: z.object({ TODO: label, IN_PROGRESS: label, COMPLETED: label }),
  transitions: z.object({ TODO: z.array(status).max(3), IN_PROGRESS: z.array(status).max(3), COMPLETED: z.array(status).max(3) }),
}).strict();

export async function validateTransition(tx: Prisma.TransactionClient, taskId: string, projectId: string | null, from: TaskStatus, to?: TaskStatus) {
  if (!to || from === to) return;
  if (projectId) {
    const project = await tx.project.findUniqueOrThrow({ where: { id: projectId }, select: { workflow: true, archived: true } });
    if (project.archived) throw new ConflictError("This project has been archived");
    if (project.workflow && !workflowSchema.parse(project.workflow).transitions[from].includes(to)) {
      throw new ConflictError("This status change is unavailable in the project workflow");
    }
  }
  if (to === "COMPLETED" && await tx.taskDependency.findFirst({ where: { taskId, blocker: { status: { not: "COMPLETED" } } } })) {
    throw new ConflictError("Complete the blocking tasks before completing this task");
  }
}
