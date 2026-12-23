// SERVICE LAYER — the business rules for authentication.
// It knows WHAT should happen ("email must be unique", "password must match"),
// but not HOW data is stored (repository's job) or how HTTP works (controller's job).
//
// Notice: it receives its helpers through the constructor as INTERFACES.
// It never says "new PrismaUserRepository()" or "import bcrypt".
// (SOLID: Dependency Inversion)
import type { IUserRepository } from "../interfaces/IUserRepository.js";
import type { IPasswordHasher } from "../interfaces/IPasswordHasher.js";
import type { ITokenService } from "../interfaces/ITokenService.js";
import { toPublicUser, type PublicUser } from "../types/user.types.js";
import { BadRequestError, ConflictError, ForbiddenError, UnauthorizedError } from "../utils/AppError.js";
import type { TwoFactorService } from "./two-factor.service.js";

// Comparing against a real bcrypt hash even when the email is unknown keeps
// login timing similar and makes account enumeration harder.
const DUMMY_PASSWORD_HASH = "$2b$12$YTK.qtMX3IqlAnG8lBwhvefXalK0tgp9oxIihmQZDuTyzkcqWQUC.";

export interface SignupInput {
  name: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

// What signup/login give back: the safe user + a token for the cookie.
export interface AuthResult {
  user: PublicUser;
  token: string;
}

export class AuthService {
  constructor(
    private readonly users: IUserRepository,
    private readonly hasher: IPasswordHasher,
    private readonly tokens: ITokenService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async signup({ name, email, password }: SignupInput): Promise<AuthResult> {
    const existing = await this.users.findByEmail(email);
    if (existing) {
      throw new ConflictError("We couldn't create an account with those details");
    }

    const passwordHash = await this.hasher.hash(password);
    // No role is passed in: the database gives every new account MEMBER.
    // Signup must never let someone choose their own role.
    const user = await this.users.create({ name, email, passwordHash });

    // Log the user in straight away after signing up
    return { user: toPublicUser(user), token: this.tokens.sign({ userId: user.id, securityVersion: user.securityVersion }) };
  }

  async login({ email, password }: LoginInput): Promise<AuthResult | { challenge: string }> {
    const user = await this.users.findByEmail(email);
    const passwordOk = await this.hasher.compare(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);

    // Same message for "no such email" and "wrong password", so attackers
    // can't use the login form to discover which emails are registered.
    if (!user || !passwordOk) {
      throw new UnauthorizedError("Invalid email or password");
    }

    // Checked only after the password matched, so this reveals nothing to a stranger.
    if (!user.isActive) {
      throw new ForbiddenError("This account has been deactivated. Contact an administrator.");
    }

    if (user.twoFactorEnabled) return { challenge: await this.twoFactor.challenge(user) };
    return { user: toPublicUser(user), token: this.tokens.sign({ userId: user.id, securityVersion: user.securityVersion }) };
  }

  // PRD 4.7: people can change their display name, but not their email.
  async updateProfile(userId: string, name: string): Promise<PublicUser> {
    await this.getCurrentUser(userId); // must still exist and be active
    return toPublicUser(await this.users.updateName(userId, name));
  }

  // PRD 4.7: change the password only after checking the current one.
  // Saving it sets passwordChangedAt, which signs out every other session;
  // we return a fresh token so the person stays signed in on this device.
  async changePassword(userId: string, version: number, currentPassword: string, newPassword: string): Promise<AuthResult> {
    const user = await this.users.findById(userId);
    if (!user || !user.isActive || user.securityVersion !== version) throw new UnauthorizedError();

    const currentOk = await this.hasher.compare(currentPassword, user.passwordHash);
    if (!currentOk) {
      throw new BadRequestError("Your current password is incorrect", { currentPassword: "Your current password is incorrect" });
    }
    if (await this.hasher.compare(newPassword, user.passwordHash)) {
      throw new BadRequestError("Choose a password you aren't already using", { newPassword: "Choose a password you aren't already using" });
    }

    const updated = await this.users.updatePassword(userId, await this.hasher.hash(newPassword), version);
    return { user: toPublicUser(updated), token: this.tokens.sign({ userId, securityVersion: updated.securityVersion }) };
  }

  async activity(userId: string) {
    return this.users.activityStats(userId);
  }

  async getCurrentUser(userId: string): Promise<PublicUser> {
    const user = await this.users.findById(userId);
    if (!user || !user.isActive) {
      // Token was valid, but the user has since been deleted or deactivated
      throw new UnauthorizedError();
    }
    return toPublicUser(user);
  }
}
