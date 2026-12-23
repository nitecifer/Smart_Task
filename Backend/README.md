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
| POST   | `/auth/login`  | `{ email, password }`       | 200 or 202 for 2FA | 400 invalid, 401 wrong |
| POST   | `/auth/logout` | —                           | 200     |                         |
| GET    | `/auth/me`     | — (needs cookie)            | 200     | 401 not logged in       |

Signup and completed sign-in set the HttpOnly `token` cookie. A `202` response from login issues an HttpOnly `mfa_challenge` cookie. Send the code to `POST /auth/2fa/verify` with that cookie to finish signing in.

### Two-factor authentication

Apply the Prisma migration with `npx prisma migrate deploy` before rolling out the new API. Set `MFA_ENCRYPTION_KEY` to the same securely stored random 32-byte base64 key on every API instance. Generate it once with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Back up the key in the secret manager. Replacing it without re-enrollment makes existing authenticator seeds unreadable.

Users enroll under **My account → Security** using a compatible authenticator app. Keep the ten one-time recovery codes offline or in a password manager. Replacing the recovery codes invalidates the old set. Password reset keeps two-factor authentication enabled. A user who loses both the authenticator and all recovery codes cannot use self-service recovery.

The API stores encrypted authenticator seeds and hashes of recovery codes. A sign-in challenge expires after five minutes. Failed factor attempts are limited per account in the database. Enrollment, recovery-code replacement, and disablement invalidate other sessions.

### Active sessions

Apply the managed sessions migration before deploying the API. Existing sign-ins issued before this release need to sign in again once to receive a managed session. Each subsequent request checks the session against its server-side record, including expiry and revocation. Sensitive account changes still invalidate earlier sessions.

**My account** shows browser and operating system labels, last activity, and up to 20 completed sign-ins from the past 30 days. Device labels come from the browser and are approximate. Last activity is updated at most every five minutes. The API stores the derived device label and timestamps. It does not store the browser's raw user-agent, IP address, or authentication token in the session record.

`GET /auth/sessions` lists your devices and activity. `DELETE /auth/sessions/:id` signs out a specific session owned by your account. `DELETE /auth/sessions/others` signs out all your other sessions. Use ordinary sign-out for the current session.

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

## Organizations and roles

A person can belong to **several organizations**, with a **different role in each** (for example Admin in "Acme" and Employee in "College Group"). Projects and tasks belong to one organization, and nobody outside it can see them.

- **Creating:** anyone signed in can create an organization (`POST /orgs`) and becomes its first **Admin**.
- **Joining:** only by invitation. An org Admin invites an email with a role; the person sees it after signing in (`GET /invites`) and accepts or declines. In development the invite email is printed in the backend terminal.
- **Which org a request is about:** the `X-Org-Id` header. `requireOrg` looks up the person's membership in that org on every request and uses their role *there* for every permission check. Not being a member looks like "not found".
- **Always an Admin:** nobody can change their own role, and the last Admin can't leave.
- Existing data from before organizations lives in **"Default workspace"**, where everyone kept the role they had.

The database stores the PRD's role names; the app shows friendlier ones:

| Stored (API, database) | Shown in the app | Can do (inside that organization) |
| --- | --- | --- |
| `ADMIN` | Admin | Everything. Invites people, changes roles (not their own), removes people, renames the org. |
| `TEAM_LEAD` | Team Lead | Creates projects, adds and removes people on projects they own, assigns tasks, edits every task and deletes any comment in those projects. |
| `MEMBER` | Employee | Manages their own projects and tasks, works on tasks in projects they've been added to, edits and deletes their own comments. |
| `VIEWER` | User | Read-only on projects they've been added to. Can't create, edit, move or comment. |

All rules live in one file, `src/policies/access.policy.ts`. Services check it before every read and write, and every project, task and comment the API returns carries a `can` object (for example `can.edit`) so the frontend shows only the actions the API will accept.

- `401` means not signed in, `403` means signed in but not allowed, `404` also covers "exists, but not yours to see".
- Roles are read from the database on every request, so a role change or removal applies immediately.

### Fixing a role from the terminal

You rarely need this (org creators are Admins; Admins change roles on the Members page). It's for recovery, e.g. an org that lost its only Admin:

```bash
npm run set-role -- someone@example.com ADMIN "Organization name"
```

Roles: `ADMIN`, `TEAM_LEAD`, `EMPLOYEE`, `USER`. The org name can be left out if the person is in only one.

### Endpoints

Signed in (no org needed):
- `GET /orgs` (your orgs and your role in each), `POST /orgs`
- `GET /invites` (invitations to your email), `POST /invites/:id/accept`, `POST /invites/:id/decline`

Inside an org (send `X-Org-Id`):
- Org: `GET /org`, `PATCH /org` (Admin), `POST /org/leave`
- Members: `GET /org/members?q=&role=ADMIN,TEAM_LEAD&status=active|deactivated&page=&pageSize=`, `PATCH /org/members/:userId/role` (Admin, not yourself), `PATCH /org/members/:userId/status` `{ "active": false|true }` (Admin, not yourself: deactivate/reactivate someone in this org; they keep their role and data but get 403 here until reactivated), `DELETE /org/members/:userId` (Admin)
- Invites: `GET /org/invites`, `POST /org/invites`, `DELETE /org/invites/:id` (all Admin)
- Projects: `GET/POST /projects` (POST takes optional `memberIds: string[]` to assign people from the org right away; Team Lead/Admin only. Each assigned person, and anyone added later via `POST /projects/:id/members`, gets their own email addressed only to them; the response's `data.emails` is `{ sent, failed }`), `GET/PATCH/DELETE /projects/:id`, `GET/POST /projects/:id/members`, `DELETE /projects/:id/members/:userId`
- Tasks: `GET/POST /tasks` (filters: `q`; `status` and `priority` take one value or a comma list like `TODO,IN_PROGRESS`; `projectId` = id or `none`; `assignee` = `me`, `none` or a user id; `due` = `overdue`, `today`, `week` or `none`; `dueBefore`, `dueAfter`, `page`, `pageSize`), `GET/PATCH/DELETE /tasks/:id`
- Comments: `GET/POST /tasks/:id/comments`, `PATCH/DELETE /comments/:id`
- Dashboard: `GET /dashboard`

## Forgot password

1. `POST /auth/forgot-password { email }` always answers the same way, so it can't reveal which emails have accounts. For a real, active account it creates a random single-use token, stores only its SHA-256 hash (table `PasswordResetToken`), and emails a link to `CLIENT_URL/reset-password?token=…`. The link expires in 30 minutes, and asking again cancels the previous link.
2. `POST /auth/reset-password { token, password }` checks the link is valid, unused and unexpired, saves the new password and marks the link used.
3. Saving the password sets `User.passwordChangedAt`. `requireAuth` rejects any login token issued before that, so a reset signs the account out on every device.

**Email in development:** `ConsoleEmailService` prints the email, including the link, in the backend terminal instead of sending it (the PRD allows mocked delivery). To send real email, write a class that implements `IEmailService` (Resend, SendGrid, SMTP) and swap it in `src/container.ts`.
