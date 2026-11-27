// Shared Prisma "select" shapes, so every repository loads related users
// the same way and never pulls a password hash by accident.
import type { Prisma } from "@prisma/client";
import type { VisibilityScope } from "../types/project.types.js";

export const userSummarySelect = {
  id: true,
  name: true,
  email: true,
  role: true,
} satisfies Prisma.UserSelect;

// Projects a user owns or has been added to.
export function projectVisibilityWhere(scope: VisibilityScope): Prisma.ProjectWhereInput {
  if (scope.kind === "all") return {};
  return {
    OR: [{ ownerId: scope.userId }, { members: { some: { userId: scope.userId } } }],
  };
}

// Tasks a user created, is assigned to, or can see through a project.
export function taskVisibilityWhere(scope: VisibilityScope): Prisma.TaskWhereInput {
  if (scope.kind === "all") return {};
  return {
    OR: [
      { userId: scope.userId },
      { assigneeId: scope.userId },
      { project: projectVisibilityWhere(scope) },
    ],
  };
}
