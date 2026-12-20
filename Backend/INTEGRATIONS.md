# Project integrations

Organization admins manage connections in **Integrations**. Start OAuth, select or enter a destination, and enable delivery for the project. Starting authorization again reconnects that project and provider. Reconnecting pauses delivery until the settings are reviewed. Keep the same provider account when reconnecting a destination with linked records.

## Configure the backend

1. Apply `20261220130000_integrations` with `npx prisma migrate deploy` before deploying the updated application and worker.
2. Store a random base64-encoded 32-byte `INTEGRATION_ENCRYPTION_KEY` in backend secrets. Give the API and worker the same key and database. Keep a secure backup. If the key is lost or replaced, reconnect the integrations and rotate their webhooks.
3. For each supported provider, set `INTEGRATION_<PROVIDER>_CLIENT_ID` and `INTEGRATION_<PROVIDER>_CLIENT_SECRET`. Exact variable names appear in `.env.example`. Set `CLIENT_URL` to the frontend origin and `API_URL` on the frontend to the public API origin.
4. Run the existing persistent worker using `npm run build` followed by `npm run worker`. The worker sends deliveries on its normal polling interval. The API queues changes in the same database transaction as the task mutation.

Register the following OAuth callback URLs on the **frontend** origin.

| Provider | Callback path | Provider setup | Synchronization |
| --- | --- | --- | --- |
| Slack | `/api/integrations/slack/callback` | Create a Slack app with the `incoming-webhook` bot scope. Choose the channel during authorization. | Posts new or changed task status and due dates. |
| Google Calendar | `/api/integrations/google/callback` | Create a Google OAuth Web client, configure consent, and enable the Calendar API. Authorize `calendar.events.owned`. Use `primary` or an owned calendar ID. | Mirrors due dates as all-day events. Completion, due-date removal, and task deletion remove linked events. |
| GitHub | `/api/integrations/github/callback` | Install a GitHub App with **Issues: Read and write** on the target repository. Authorize the GitHub App user token and enter `owner/repository`. | Opens or updates linked issues. Task completion or deletion closes an issue. A configured signed repository webhook can also close or reopen linked tasks. |
| Microsoft Teams | `/api/integrations/teams/callback` | Register an Entra Web application for work or school accounts. Grant delegated Microsoft Graph `ChannelMessage.Send`. Enter the team GUID, a slash, and the channel ID. | Posts new or changed task status and due dates as the connected user. |

## GitHub webhook

Generate the signing secret in the connection settings, then register the displayed API URL in the repository’s webhook settings with `application/json`, the generated secret, and **Issues** events. After rotation, update the repository's secret. The old secret stops working immediately. GitHub updates only mapped issues, and Smart Task still checks permissions, project workflow transitions, and unfinished blockers. Signed delivery bodies are deduplicated.

## Delivery and privacy

Task titles stay private unless an admin enables sharing for the selected destination. Smart Task sends task status, dates where supported, and an authenticated task link. Task descriptions and member data are excluded. OAuth tokens and Slack URLs are encrypted in the database. Restrict log access and redact OAuth callback query parameters in hosting or proxy access logs.

Synchronization starts with future task changes, including updates made by automation. Rapid edits can combine into a single delivery for the latest task state. Rate-limit responses retry with bounded backoff. For a timeout or uncertain delivery, check the remote service before retrying. A retry can duplicate a Slack or Teams post or an issue creation if the original request reached the provider before the connection failed.

Removing a connection deletes its stored credentials and local delivery records. Previously delivered remote objects can be managed in the provider. Revoke the provider grant there if the account should stop authorizing the app.
