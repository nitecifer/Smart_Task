// COMPOSITION ROOT — the one place where we choose the real implementations
// and plug them together ("dependency injection" done by hand).
//
// Every other file only knows about interfaces. If you want to swap bcrypt
// for argon2, or Prisma for something else, you change ONE line here.
import { prisma } from "./lib/prisma.js";
import { env } from "./config/env.js";
import { PrismaUserRepository } from "./repositories/user.repository.js";
import { PrismaProjectRepository } from "./repositories/project.repository.js";
import { PrismaTaskRepository } from "./repositories/task.repository.js";
import { DashboardRepository } from "./repositories/dashboard.repository.js";
import { PrismaCommentRepository } from "./repositories/comment.repository.js";
import { PrismaPasswordResetRepository } from "./repositories/password-reset.repository.js";
import { PrismaOrgRepository } from "./repositories/org.repository.js";
import { BcryptPasswordHasher } from "./services/password-hasher.service.js";
import { JwtTokenService } from "./services/token.service.js";
import { AuthService } from "./services/auth.service.js";
import { TwoFactorService } from "./services/two-factor.service.js";
import { SessionService } from "./services/session.service.js";
import { SessionRepository } from "./repositories/session.repository.js";
import { ProjectService } from "./services/project.service.js";
import { TaskService } from "./services/task.service.js";
import { CommentService } from "./services/comment.service.js";
import { OrgService } from "./services/org.service.js";
import { PasswordResetService } from "./services/password-reset.service.js";
import { ConsoleEmailService } from "./services/console-email.service.js";
import { SmtpEmailService } from "./services/smtp-email.service.js";
import type { IEmailService } from "./interfaces/IEmailService.js";
import { AuthController } from "./controllers/auth.controller.js";
import { ProjectController } from "./controllers/project.controller.js";
import { TaskController } from "./controllers/task.controller.js";
import { OrgController } from "./controllers/org.controller.js";
import { createRequireAuth } from "./middleware/requireAuth.js";
import { createRequireOrg } from "./middleware/requireOrg.js";

// Repositories (database access)
const userRepository = new PrismaUserRepository(prisma);
const projectRepository = new PrismaProjectRepository(prisma);
const taskRepository = new PrismaTaskRepository(prisma);
const commentRepository = new PrismaCommentRepository(prisma);
const passwordResetRepository = new PrismaPasswordResetRepository(prisma);
const orgRepository = new PrismaOrgRepository(prisma);

// Helper services
const passwordHasher = new BcryptPasswordHasher(12);
const tokenService = new JwtTokenService(env.JWT_SECRET, env.JWT_EXPIRES_IN);
const sessionStore = new SessionRepository(prisma);
const sessionService = new SessionService(tokenService, sessionStore);
// Real email when SMTP is configured in .env, otherwise printed to the terminal.
export const emailService: IEmailService = env.SMTP
  ? new SmtpEmailService({ ...env.SMTP, from: env.EMAIL_FROM })
  : new ConsoleEmailService();

// Business services
const twoFactorService = new TwoFactorService(prisma, passwordHasher);
const authService = new AuthService(userRepository, passwordHasher, twoFactorService);
const projectService = new ProjectService(projectRepository, userRepository, taskRepository, orgRepository, emailService, env.CLIENT_URL);
export const taskService = new TaskService(taskRepository, projectRepository);
const commentService = new CommentService(commentRepository, taskService);
const orgService = new OrgService(orgRepository, userRepository, emailService, env.CLIENT_URL);
const passwordResetService = new PasswordResetService(
  userRepository,
  passwordResetRepository,
  passwordHasher,
  emailService,
  env.CLIENT_URL,
);

// HTTP layer
export const authController = new AuthController(authService, passwordResetService, twoFactorService, sessionService, sessionStore);
export const projectController = new ProjectController(projectService);
export const taskController = new TaskController(taskService, commentService, new DashboardRepository(prisma));
export const orgController = new OrgController(orgService);
export const requireAuth = createRequireAuth(tokenService, sessionStore);
export const requireOrg = createRequireOrg(orgRepository);
