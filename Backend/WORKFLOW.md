# Workflow automation and collaboration

## Local setup

Start the existing local PostgreSQL instance, then run these commands from `Backend`.

```powershell
npm ci
npx prisma migrate deploy
npm run build
```

Run `npm run dev` and `npm run worker` in separate terminals from `Backend`. Run `npm run dev` from `frontend` to start the web app. Open **Automation** from the sidebar, or open a project or task to configure its workflow and relationships.

## Deployment

1. Apply the additive migration `20261220120000_workflow_collaboration` to the intended database using `npx prisma migrate deploy` from `Backend`. The migration adds nullable columns and new tables without rewriting existing task statuses or deleting records.
2. Deploy the Express API with the existing `Backend` root directory and the Next.js app with its existing root. Keep the frontend `API_URL` pointed at the deployed API and the backend `CLIENT_URL` pointed at the production frontend origin. Deploy the backend first so frontend pages can call the new endpoints.
3. Run `npm ci`, `npm run build`, and `npm run worker` from `Backend` on a persistent service or container with the same `DATABASE_URL` as the API. The worker process handles actions, reminders, and recurring tasks. The API and Next.js processes serve requests independently. Configure your host to restart the worker when it exits.
4. Verify that the first automation executes, a new task update reaches a second browser, and an unauthorized account cannot open the task. Production load and email delivery depend on the hosting and SMTP configuration.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Backend and worker | Existing PostgreSQL connection. Use the intended environment. |
| `JWT_SECRET` | Backend and worker | Existing server configuration required by the shared service container. |
| `CLIENT_URL` | Backend and worker | Existing frontend origin for requests and notification links. |
| `API_URL` | Next.js | Existing server-side API base URL. |
| `AUTOMATION_POLL_MS` | Worker | Optional interval, default 15000 ms. Accepted range is 5000–3600000 ms. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Backend and worker | Existing optional SMTP configuration. Notification emails also require the recipient to opt in. |

## Routes

| Location | Operations |
| --- | --- |
| `/automation` | `GET` rules, metrics, schedules and execution history. `POST` creates a rule. |
| `/automation/:id` | `PUT` edits or enables a rule. `DELETE` archives it while retaining its history. |
| `/automation/executions/:id/retry` | `POST` retries a failed execution of an enabled rule. |
| `/collaboration/tasks/:id` | `GET` dependency overview and activity timeline. Pass `q` to search activity. |
| `/collaboration/tasks/:id/relations` | `PATCH` sets a parent or adds or removes a blocker. |
| `/collaboration/projects/:id/workflow` | `PATCH` sets stage labels and allowed transitions. |
| `/collaboration/notifications` | `GET` the current user's inbox. Supports `category` and `page`. |
| `/collaboration/notifications/read` | `PATCH` marks one notification, or all visible notifications, as read. |
| `/collaboration/notifications/preferences` | `PUT` saves category mutes and email opt-in. |
| `/collaboration/presence`, `/collaboration/live` | `POST` records a heartbeat or typing status. `GET` reads a permission-scoped snapshot. |
| Frontend `/api/collaboration` | `GET` streams server-sent snapshots. `POST` sends typing updates from the same origin. |

Express routes use the existing session and organization header. Use the existing task comment endpoint to post a reply with `parentId`. Type a mention as `@teammate@example.com`. A notification is created only if the teammate has access to the task. Send `expectedUpdatedAt` with task and comment edits for optimistic concurrency checks.

## Operational behavior

- Recurrence uses UTC. Monthly rules use the original day of the month when available and the last day of shorter months. After downtime, a due rule generates one occurrence and advances to the next future interval. The custom schedule is an interval in minutes.
- Project workflows configure names and transitions over the existing three statuses. Reporting keeps using those stable status values.
- Automation actions run with the current permissions of the last person who saved the rule. Worker changes do not enqueue further task triggers. Database transactions serialize execution and use a unique rule and trigger key for idempotency. The last 50 executions are displayed, and rule deletion retains execution history.
- Live snapshots use a short-lived same-origin SSE connection with automatic reconnect and database-backed presence. They sample task detail approximately every 2 seconds and other pages approximately every 5 seconds. Polling and retry limits are per API instance. Tune connection counts and query load on your hosting plan before broad rollout.
- SMTP delivery uses an at-most-once attempt to avoid duplicate sends. An interrupted or failed attempt leaves the in-app notification available. Email delivery is not automatically retried.

## Verification commands

Run from `Backend`.

```powershell
node --import tsx --test tests/automation-policy.test.ts
npm run typecheck
npm run build
```

Run from `frontend`.

```powershell
npm run lint
npx playwright test --config playwright.dashboard.config.ts
npm run test:e2e
npm run build
```

The dashboard suite uses the dedicated local test schema through its Playwright configuration. Keep it separate from application and production data.
