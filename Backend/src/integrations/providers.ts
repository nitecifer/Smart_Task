import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const providerSchema = z.enum(["slack", "google", "github", "teams"]);
export type Provider = z.infer<typeof providerSchema>;
const providers = {
  slack: ["https://slack.com/oauth/v2/authorize", "https://slack.com/api/oauth.v2.access", "incoming-webhook"],
  google: ["https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token", "https://www.googleapis.com/auth/calendar.events.owned"],
  github: ["https://github.com/login/oauth/authorize", "https://github.com/login/oauth/access_token", "offline_access"],
  teams: ["https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize", "https://login.microsoftonline.com/organizations/oauth2/v2.0/token", "offline_access https://graph.microsoft.com/ChannelMessage.Send"],
} as const;

function key() {
  const value = Buffer.from(process.env.INTEGRATION_ENCRYPTION_KEY ?? "", "base64");
  if (value.length !== 32) throw new Error("Integration encryption is unavailable");
  return value;
}

export const nonce = () => randomBytes(32).toString("base64url");
export function hash(value: string | Buffer) { return createHash("sha256").update(value).digest("hex"); }

export function seal(value: string, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString("base64url")).join(".");
}

export function unseal(value: string, context: string) {
  const [iv, tag, ciphertext] = value.split(".").map(part => Buffer.from(part, "base64url"));
  const cipher = createDecipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(ciphertext), cipher.final()]).toString("utf8");
}

export function validSignature(body: Buffer, secret: string, header: string | undefined) {
  if (!header || !/^sha256=[0-9a-f]{64}$/i.test(header)) return false;
  return timingSafeEqual(Buffer.from(header.slice(7), "hex"), createHmac("sha256", secret).update(body).digest());
}

export function configured(provider: Provider) {
  try { key(); } catch { return false; }
  const prefix = `INTEGRATION_${provider.toUpperCase()}`;
  return Boolean(process.env[`${prefix}_CLIENT_ID`] && process.env[`${prefix}_CLIENT_SECRET`]);
}

function config(provider: Provider) {
  if (!configured(provider)) throw new ProviderError("Provider is not configured", 503);
  const prefix = `INTEGRATION_${provider.toUpperCase()}`;
  const response = new URL(`/api/integrations/${provider}/callback`, process.env.CLIENT_URL ?? "http://localhost:3000");
  return { client: process.env[`${prefix}_CLIENT_ID`]!, secret: process.env[`${prefix}_CLIENT_SECRET`]!, redirect: response.toString() };
}

export function authorizationUrl(provider: Provider, state: string, verifier: string) {
  const { client, redirect } = config(provider);
  const [authorize, , scope] = providers[provider];
  const url = new URL(authorize);
  url.search = new URLSearchParams({ client_id: client, redirect_uri: redirect, response_type: "code", state }).toString();
  if (scope) url.searchParams.set("scope", scope);
  if (provider !== "slack") {
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
  }
  if (provider === "google") { url.searchParams.set("access_type", "offline"); url.searchParams.set("prompt", "consent"); }
  return url.toString();
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const tokenSchema = z.object({ access: z.string().min(1), refresh: z.string().optional(), expires: z.number().optional(), webhook: z.string().optional() });
export type Credentials = z.infer<typeof tokenSchema>;
export const parseCredentials = (serialized: string) => tokenSchema.parse(JSON.parse(serialized));

export async function exchange(provider: Provider, grant: { code: string; verifier: string } | { refresh: string }, request: typeof fetch = fetch): Promise<Credentials> {
  const { client, secret, redirect } = config(provider);
  const fields = new URLSearchParams({ client_id: client, client_secret: secret });
  if ("code" in grant) {
    fields.set("code", grant.code);
    fields.set("redirect_uri", redirect);
    if (provider !== "slack") { fields.set("grant_type", "authorization_code"); fields.set("code_verifier", grant.verifier); }
  } else {
    fields.set("grant_type", "refresh_token"); fields.set("refresh_token", grant.refresh);
  }
  const response = await request(providers[provider][1], { method: "POST", headers: { Accept: "application/json" }, body: fields, redirect: "error", signal: AbortSignal.timeout(8000) });
  const data = z.object({ access_token: z.string().min(1), refresh_token: z.string().optional(), expires_in: z.number().positive().optional(), incoming_webhook: z.object({ url: z.string() }).optional() }).safeParse(await response.json().catch(() => null));
  if (!response.ok || !data.success) throw new ProviderError("Provider authorization failed. Reconnect the integration.", response.status);
  const body = data.data;
  if (provider === "slack" && "code" in grant && !body.incoming_webhook) throw new ProviderError("Slack did not authorize a destination channel", 400);
  if (body.incoming_webhook) slackWebhook(body.incoming_webhook.url);
  return { access: body.access_token, refresh: body.refresh_token, expires: body.expires_in ? Date.now() + body.expires_in * 1000 : undefined, webhook: body.incoming_webhook?.url };
}

function slackWebhook(value: string) {
  if (!/^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9]+\/[A-Za-z0-9]+\/[\w-]+$/.test(value)) throw new ProviderError("Invalid Slack webhook destination", 400);
  return value;
}

export function validDestination(provider: Provider, input: string) {
  if (provider === "slack") return "Authorized Slack channel";
  if (provider === "google" && /^(?:primary|[\w.+-]+@(?:[\w.-]+))$/.test(input)) return input;
  if (provider === "github" && /^[\w-]+\/[\w.-]+$/.test(input) && !input.split("/").some(part => part === "." || part === "..")) return input.toLowerCase();
  if (provider === "teams" && /^[0-9a-f-]{36}\/[A-Za-z0-9:._@-]+$/i.test(input)) return input;
  throw new ProviderError("Enter a valid provider destination", 400);
}

type SyncTask = { id: string; title: string; status: string; dueDate: Date | null };

export async function syncTask(input: { provider: Provider; destination: string; credentials: Credentials; externalId: string | null; task: SyncTask | null; taskId: string; connectionId: string; revision: number; includeTitle: boolean }, request: typeof fetch = fetch) {
  const { provider, task, credentials, externalId } = input;
  const destination = validDestination(provider, input.destination);
  const title = input.includeTitle && task ? task.title : `Smart Task ${input.taskId}`;
  const status = task?.status ?? "DELETED";
  const due = task?.dueDate?.toISOString().slice(0, 10);
  const link = new URL(`/tasks/${encodeURIComponent(input.taskId)}`, process.env.CLIENT_URL ?? "http://localhost:3000").toString();
  const message = `${title}\nStatus: ${status}${due ? `\nDue: ${due}` : ""}\n${link}`;

  async function send(url: string, method: string, body?: unknown, allowed: number[] = []) {
    const response = await request(url, {
      method, redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { ...(provider === "slack" ? {} : { Authorization: `Bearer ${credentials.access}` }), Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok && !allowed.includes(response.status)) throw new ProviderError(`Provider rejected the request (HTTP ${response.status})`, response.status);
    return response;
  }

  if (provider === "slack" || provider === "teams") {
    if (!task) return null;
    if (provider === "slack") await send(slackWebhook(credentials.webhook ?? ""), "POST", { text: message, mrkdwn: false, unfurl_links: false, unfurl_media: false });
    else {
      const [team, channel] = destination.split("/").map(encodeURIComponent);
      await send(`https://graph.microsoft.com/v1.0/teams/${team}/channels/${channel}/messages`, "POST", { body: { contentType: "text", content: message } });
    }
    return null;
  }
  if (provider === "google") {
    const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(destination)}/events`;
    const id = externalId ?? hash(`${input.connectionId}:${input.taskId}:${input.revision}`);
    if (!due || status === "COMPLETED") {
      if (externalId) await send(`${base}/${id}`, "DELETE", undefined, [404, 410]);
      return null;
    }
    const end = new Date(Date.parse(due) + 86400000).toISOString().slice(0, 10);
    const event = { summary: title, description: link, start: { date: due }, end: { date: end } };
    const existing = await send(`${base}/${id}`, "PUT", event, [404, 410]);
    if (existing.status === 404 || existing.status === 410) {
      const created = await send(base, "POST", { id, ...event }, [409]);
      if (created.status === 409) await send(`${base}/${id}`, "PUT", event);
    }
    return id;
  }
  const base = `https://api.github.com/repos/${destination.split("/").map(encodeURIComponent).join("/")}/issues`;
  if (externalId) {
    if (!/^\d+$/.test(externalId)) throw new ProviderError("Invalid linked issue number", 400);
    await send(`${base}/${externalId}`, "PATCH", task ? { title, state: status === "COMPLETED" ? "closed" : "open" } : { state: "closed" });
    return externalId;
  }
  if (!task || status === "COMPLETED") return null;
  const response = await send(base, "POST", { title, body: link });
  return String(z.object({ number: z.number().int().positive() }).parse(await response.json()).number);
}
