// ACCESS POLICY — every role rule from section 4.8 of the PRD, in one place.
// The Actor's role is their role in the CURRENT organization (roles are per org).
//
// These are plain functions: they take "who is asking" (the Actor) and the
// thing they're asking about, and answer yes or no. They never touch the
// database or HTTP, so they're easy to read, test and change.
//
// Services call them before doing anything, and also use them to tell the
// frontend which buttons to show (the `can` flags on every response), so the
// UI and the API can never disagree about what's allowed.
//
// Stored role -> name shown in the app:
//   ADMIN -> Admin, TEAM_LEAD -> Team Lead, MEMBER -> Employee, VIEWER -> User
//
//   ADMIN      everything; manages users and roles
//   TEAM_LEAD  creates projects, manages their members, assigns tasks,
//              edits every task and deletes any comment in projects they own
//   MEMBER     manages their own projects and tasks, works on tasks in
//              projects they've been added to, edits their own comments
//   VIEWER     read-only on projects they've been added to
import type { Actor } from "../types/user.types.js";
import type { VisibilityScope } from "../types/project.types.js";

// What the rules need to know about a project.
export interface ProjectAccessContext {
  ownerId: string;
  memberIds: string[];
}

// What the rules need to know about a task.
export interface TaskAccessContext {
  userId: string; // creator
  assigneeId: string | null;
  project: ProjectAccessContext | null;
}

export interface CommentAccessContext {
  userId: string; // author
}

const isAdmin = (a: Actor) => a.role === "ADMIN";

// A Viewer (shown as "User") never writes anything, even on things they created before their
// role was changed. Every write rule starts with this check.
const canWrite = (a: Actor) => a.role !== "VIEWER";

const isOwner = (a: Actor, p: ProjectAccessContext) => p.ownerId === a.id;
const isMember = (a: Actor, p: ProjectAccessContext) => p.memberIds.includes(a.id);
const leads = (a: Actor, p: ProjectAccessContext) => a.role === "TEAM_LEAD" && isOwner(a, p);

// ---------- Lists ----------

// Admins see everything in their org; everyone else sees what they're part of.
export function visibilityScope(a: Actor): VisibilityScope {
  return isAdmin(a) ? { kind: "all", orgId: a.orgId } : { kind: "user", userId: a.id, orgId: a.orgId };
}

// ---------- Projects ----------

export function canCreateProject(a: Actor): boolean {
  return canWrite(a);
}

export function canViewProject(a: Actor, p: ProjectAccessContext): boolean {
  return isAdmin(a) || isOwner(a, p) || isMember(a, p);
}

export function canEditProject(a: Actor, p: ProjectAccessContext): boolean {
  return canWrite(a) && (isAdmin(a) || isOwner(a, p));
}

export function canDeleteProject(a: Actor, p: ProjectAccessContext): boolean {
  return canEditProject(a, p);
}

// Only a Team Lead who owns the project (or an Admin) adds and removes people.
export function canManageMembers(a: Actor, p: ProjectAccessContext): boolean {
  return isAdmin(a) || leads(a, p);
}

// ---------- Tasks ----------

export function canViewTask(a: Actor, t: TaskAccessContext): boolean {
  if (isAdmin(a)) return true;
  // A removed project member must lose access to its tasks, even ones they
  // created. Personal tasks remain visible to their creator or assignee.
  if (t.project !== null) return canViewProject(a, t.project);
  return t.userId === a.id || t.assigneeId === a.id;
}

// project = null means a personal task.
export function canCreateTaskIn(a: Actor, project: ProjectAccessContext | null): boolean {
  if (!canWrite(a)) return false;
  if (project === null) return true;
  return isAdmin(a) || isOwner(a, project) || isMember(a, project);
}

// Covers editing fields and moving the task on the Kanban board.
export function canEditTask(a: Actor, t: TaskAccessContext): boolean {
  return (
    canWrite(a) &&
    (isAdmin(a) || t.userId === a.id || t.assigneeId === a.id || (t.project !== null && isOwner(a, t.project)))
  );
}

export function canDeleteTask(a: Actor, t: TaskAccessContext): boolean {
  return canWrite(a) && (isAdmin(a) || t.userId === a.id || (t.project !== null && isOwner(a, t.project)));
}

// Assigning only makes sense inside a project, and only its Team Lead or an Admin does it.
export function canAssignTasks(a: Actor, project: ProjectAccessContext | null): boolean {
  return project !== null && (isAdmin(a) || leads(a, project));
}

// ---------- Comments ----------

export function canComment(a: Actor, t: TaskAccessContext): boolean {
  return canWrite(a) && canViewTask(a, t);
}

export function canEditComment(a: Actor, c: CommentAccessContext): boolean {
  return canWrite(a) && c.userId === a.id;
}

export function canDeleteComment(a: Actor, c: CommentAccessContext, t: TaskAccessContext): boolean {
  return canWrite(a) && (isAdmin(a) || c.userId === a.id || (t.project !== null && leads(a, t.project)));
}

// ---------- Users ----------

// Invite people, change roles, remove people, rename the org.
export function canManageOrg(a: Actor): boolean {
  return isAdmin(a);
}
