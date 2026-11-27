# Smart Task Manager — Backend

Express + TypeScript + PostgreSQL (Prisma) REST API.

## Run it locally

1. Start Docker Desktop.
2. `npm install`
3. Copy `.env.example` to `.env` and set `JWT_SECRET` to a long random string.
4. `npm run db:up` — starts PostgreSQL in Docker (on port 5433)
5. `npm run db:migrate` — creates the tables
6. `npm run dev` — starts the API at http://localhost:5000 (restarts on file save)

`npm run db:studio` opens a browser UI to look at the database.

## Auth endpoints

| Method | URL            | Body                        | Success | Errors                  |
| ------ | -------------- | --------------------------- | ------- | ----------------------- |
| POST   | `/auth/signup` | `{ name, email, password }` | 201     | 400 invalid, 409 taken  |
| POST   | `/auth/login`  | `{ email, password }`       | 200     | 400 invalid, 401 wrong  |
| POST   | `/auth/logout` | —                           | 200     |                         |
| GET    | `/auth/me`     | — (needs cookie)            | 200     | 401 not logged in       |

Login and signup set an HttpOnly cookie named `token` (a JWT). The browser sends it
back automatically; the frontend must use `credentials: "include"` in `fetch`.

## Architecture (layered, SOLID)

```
Request -> Route -> Controller -> Service -> Repository -> Database
                    (HTTP only)   (rules)    (DB only)
```

Each layer depends on **interfaces**, not concrete classes. All real classes are
created and connected in one place: `src/container.ts`.

```
src/
  index.ts                         starts the server
  app.ts                           middleware + routes, in order
  container.ts                     builds and wires all classes (dependency injection)
  config/env.ts                    reads and checks .env
  config/cookie.ts                 auth cookie name + settings
  lib/prisma.ts                    shared database client
  types/user.types.ts              User / PublicUser shapes
  interfaces/                      contracts: IUserRepository, IPasswordHasher, ITokenService
  repositories/user.repository.ts  PrismaUserRepository - database reads/writes only
  services/auth.service.ts         AuthService - signup/login/current-user rules
  services/password-hasher.service.ts  BcryptPasswordHasher
  services/token.service.ts        JwtTokenService
  controllers/auth.controller.ts   AuthController - request in, response out
  routes/auth.routes.ts            URL -> controller method
  validators/auth.validators.ts    Zod input rules
  middleware/requireAuth.ts        blocks requests without a valid token
  middleware/errorHandler.ts       turns errors into JSON responses
  utils/AppError.ts                errors with HTTP status codes
prisma/schema.prisma               database tables
```

To add a new feature (e.g. Projects), follow the same pattern:
`IProjectRepository` -> `PrismaProjectRepository` -> `ProjectService` -> `ProjectController` -> `createProjectRouter`, then wire them in `container.ts`.

## Roles and permissions

Every user has one role (PRD section 4.8). New signups are always **Member**.

| Role | Can do |
| --- | --- |
| Admin | Everything. Manages users: change roles (not their own), deactivate accounts. |
| Team Lead | Creates projects, adds and removes people on projects they own, assigns tasks, edits every task and deletes any comment in those projects. |
| Member | Manages their own projects and tasks, works on tasks in projects they've been added to, edits and deletes their own comments. |
| Viewer | Read-only on projects they've been added to. Can't create, edit, move or comment. |

All rules live in one file, `src/policies/access.policy.ts`. Services check it before every read and write, and every project, task and comment the API returns carries a `can` object (for example `can.edit`) so the frontend shows only the actions the API will accept.

- `401` means not signed in, `403` means signed in but not allowed, `404` also covers "exists, but not yours to see".
- The role is read from the database on every request, so a role change or deactivation applies immediately.

### Making the first Admin

```bash
npm run set-role -- you@example.com ADMIN
```

After that, the Admin manages everyone else's role from the **Users** page in the app.

### Endpoints added

- Projects: `GET/POST /projects`, `GET/PATCH/DELETE /projects/:id`
- Members: `GET/POST /projects/:id/members`, `DELETE /projects/:id/members/:userId`
- Tasks: `GET/POST /tasks` (filters: `q`, `status`, `priority`, `projectId`, `dueBefore`, `dueAfter`, `page`, `pageSize`), `GET/PATCH/DELETE /tasks/:id`
- Comments: `GET/POST /tasks/:id/comments`, `PATCH/DELETE /comments/:id`
- Dashboard: `GET /dashboard`
- Admin only: `GET /admin/users`, `PATCH /admin/users/:id/role`, `PATCH /admin/users/:id/status`

## Forgot password

1. `POST /auth/forgot-password { email }` always answers the same way, so it can't reveal which emails have accounts. For a real, active account it creates a random single-use token, stores only its SHA-256 hash (table `PasswordResetToken`), and emails a link to `CLIENT_URL/reset-password?token=…`. The link expires in 30 minutes, and asking again cancels the previous link.
2. `POST /auth/reset-password { token, password }` checks the link is valid, unused and unexpired, saves the new password and marks the link used.
3. Saving the password sets `User.passwordChangedAt`. `requireAuth` rejects any login token issued before that, so a reset signs the account out on every device.

**Email in development:** `ConsoleEmailService` prints the email, including the link, in the backend terminal instead of sending it (the PRD allows mocked delivery). To send real email, write a class that implements `IEmailService` (Resend, SendGrid, SMTP) and swap it in `src/container.ts`.
