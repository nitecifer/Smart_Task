// CONTROLLER LAYER — HTTP in and out for Admin user management.
import type { Request, Response } from "express";
import type { AdminService } from "../services/admin.service.js";
import { getActor } from "../middleware/requireAuth.js";
import { listUsersQuery, setRoleSchema, setStatusSchema } from "../validators/app.validators.js";

export class AdminController {
  constructor(private readonly admin: AdminService) {}

  // GET /admin/users?q=
  listUsers = async (req: Request, res: Response) => {
    const { q } = listUsersQuery.parse(req.query);
    const users = await this.admin.listUsers(getActor(req), q);
    res.json({ success: true, data: { users } });
  };

  // PATCH /admin/users/:id/role  { role }
  setRole = async (req: Request<{ id: string }>, res: Response) => {
    const { role } = setRoleSchema.parse(req.body);
    const user = await this.admin.setRole(getActor(req), req.params.id, role);
    res.json({ success: true, data: { user } });
  };

  // PATCH /admin/users/:id/status  { isActive }
  setStatus = async (req: Request<{ id: string }>, res: Response) => {
    const { isActive } = setStatusSchema.parse(req.body);
    const user = await this.admin.setStatus(getActor(req), req.params.id, isActive);
    res.json({ success: true, data: { user } });
  };
}
