// SERVICE LAYER — user management for Admins (PRD section 4.8).
import type { IUserRepository } from "../interfaces/IUserRepository.js";
import { canManageUsers } from "../policies/access.policy.js";
import { toPublicUser, type Actor, type Role } from "../types/user.types.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "../utils/AppError.js";

export class AdminService {
  constructor(private readonly users: IUserRepository) {}

  async listUsers(actor: Actor, q?: string) {
    this.assertAdmin(actor);
    return (await this.users.list(q)).map(toPublicUser);
  }

  async setRole(actor: Actor, userId: string, role: Role) {
    this.assertAdmin(actor);
    // Stops the last Admin from locking everyone out by demoting themselves.
    if (userId === actor.id) {
      throw new BadRequestError("You can't change your own role");
    }
    await this.assertExists(userId);
    return toPublicUser(await this.users.updateRole(userId, role));
  }

  async setStatus(actor: Actor, userId: string, isActive: boolean) {
    this.assertAdmin(actor);
    if (userId === actor.id) {
      throw new BadRequestError("You can't deactivate your own account");
    }
    await this.assertExists(userId);
    return toPublicUser(await this.users.updateStatus(userId, isActive));
  }

  private assertAdmin(actor: Actor) {
    if (!canManageUsers(actor)) throw new ForbiddenError("Only Admins can manage users");
  }

  private async assertExists(userId: string) {
    if (!(await this.users.findById(userId))) throw new NotFoundError("User not found");
  }
}
