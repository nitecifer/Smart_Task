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
import { PrismaCommentRepository } from "./repositories/comment.repository.js";
import { PrismaPasswordResetRepository } from "./repositories/password-reset.repository.js";
import { BcryptPasswordHasher } from "./services/password-hasher.service.js";
import { JwtTokenService } from "./services/token.service.js";
import { AuthService } from "./services/auth.service.js";
import { ProjectService } from "./services/project.service.js";
import { TaskService } from "./services/task.service.js";
import { CommentService } from "./services/comment.service.js";
import { AdminService } from "./services/admin.service.js";
import { PasswordResetService } from "./services/password-reset.service.js";
import { ConsoleEmailService } from "./services/console-email.service.js";
import { AuthController } from "./controllers/auth.controller.js";
import { ProjectController } from "./controllers/project.controller.js";
import { TaskController } from "./controllers/task.controller.js";
import { AdminController } from "./controllers/admin.controller.js";
import { createRequireAuth } from "./middleware/requireAuth.js";

// Repositories (database access)
const userRepository = new PrismaUserRepository(prisma);
const projectRepository = new PrismaProjectRepository(prisma);
const taskRepository = new PrismaTaskRepository(prisma);
const commentRepository = new PrismaCommentRepository(prisma);
const passwordResetRepository = new PrismaPasswordResetRepository(prisma);

// Helper services
const passwordHasher = new BcryptPasswordHasher(12);
const tokenService = new JwtTokenService(env.JWT_SECRET, env.JWT_EXPIRES_IN);
// Prints emails to the terminal for now. Swap for a real email provider here.
const emailService = new ConsoleEmailService();

// Business services
const authService = new AuthService(userRepository, passwordHasher, tokenService);
const projectService = new ProjectService(projectRepository, userRepository, taskRepository);
const taskService = new TaskService(taskRepository, projectRepository);
const commentService = new CommentService(commentRepository, taskService);
const adminService = new AdminService(userRepository);
const passwordResetService = new PasswordResetService(
  userRepository,
  passwordResetRepository,
  passwordHasher,
  emailService,
  env.CLIENT_URL,
);

// HTTP layer
export const authController = new AuthController(authService, passwordResetService);
export const projectController = new ProjectController(projectService);
export const taskController = new TaskController(taskService, commentService);
export const adminController = new AdminController(adminService);
export const requireAuth = createRequireAuth(tokenService, userRepository);
