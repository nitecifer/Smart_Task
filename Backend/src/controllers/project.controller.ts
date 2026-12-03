// CONTROLLER LAYER — HTTP in and out for projects and their members.
// Validation and the response shape live here; every rule lives in the service.
import type { Request, Response } from "express";
import type { ProjectService } from "../services/project.service.js";
import { getActor } from "../middleware/requireAuth.js";
import {
  addMemberSchema,
  createProjectSchema,
  listProjectsQuery,
  updateProjectSchema,
} from "../validators/app.validators.js";

export class ProjectController {
  constructor(private readonly projects: ProjectService) {}

  // GET /projects?archived=true
  list = async (req: Request, res: Response) => {
    const { archived } = listProjectsQuery.parse(req.query);
    const projects = await this.projects.list(getActor(req), archived);
    res.json({ success: true, data: { projects } });
  };

  // POST /projects  { name, description?, color? }
  create = async (req: Request, res: Response) => {
    const { project, emails } = await this.projects.create(getActor(req), createProjectSchema.parse(req.body));
    res.status(201).json({ success: true, data: { project, emails } });
  };

  // GET /projects/:id
  get = async (req: Request<{ id: string }>, res: Response) => {
    const project = await this.projects.get(getActor(req), req.params.id);
    res.json({ success: true, data: { project } });
  };

  // PATCH /projects/:id  { name?, description?, color?, archived? }
  update = async (req: Request<{ id: string }>, res: Response) => {
    const project = await this.projects.update(getActor(req), req.params.id, updateProjectSchema.parse(req.body));
    res.json({ success: true, data: { project } });
  };

  // DELETE /projects/:id
  delete = async (req: Request<{ id: string }>, res: Response) => {
    await this.projects.delete(getActor(req), req.params.id);
    res.json({ success: true, message: "Project deleted" });
  };

  // GET /projects/:id/members
  listMembers = async (req: Request<{ id: string }>, res: Response) => {
    const project = await this.projects.get(getActor(req), req.params.id);
    res.json({ success: true, data: { owner: project.owner, members: project.members } });
  };

  // POST /projects/:id/members  { email }
  addMember = async (req: Request<{ id: string }>, res: Response) => {
    const { email } = addMemberSchema.parse(req.body);
    const { project, emails } = await this.projects.addMember(getActor(req), req.params.id, email);
    res.status(201).json({ success: true, data: { project, emails } });
  };

  // DELETE /projects/:id/members/:userId
  removeMember = async (req: Request<{ id: string; userId: string }>, res: Response) => {
    const project = await this.projects.removeMember(getActor(req), req.params.id, req.params.userId);
    res.json({ success: true, data: { project } });
  };
}
