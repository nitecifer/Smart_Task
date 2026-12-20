import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { seal, unseal, syncTask, validSignature, validDestination } from "../src/integrations/providers.js";

test("stored credentials are bound to their connection and webhook signatures cover raw JSON", () => {
  process.env.INTEGRATION_ENCRYPTION_KEY = Buffer.alloc(32, 23).toString("base64");
  const ciphertext = seal("fixture credential", "connection A");
  assert.equal(unseal(ciphertext, "connection A"), "fixture credential");
  assert.throws(() => unseal(ciphertext, "connection B"));
  const payload = Buffer.from('{"action":"closed"}');
  const signature = "sha256=" + createHmac("sha256", "fixture").update(payload).digest("hex");
  assert.equal(validSignature(payload, "fixture", signature), true);
  assert.equal(validSignature(Buffer.from('{ "action": "closed" }'), "fixture", signature), false);
  assert.throws(() => validDestination("github", "org/.."));
});

test("provider adapters send bounded payloads to fixed hosts and map lifecycle updates", async () => {
  const calls: { url: string; method?: string; body: Record<string, unknown> }[] = [];
  const request: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: JSON.parse(String(init?.body ?? "{}")) });
    if (String(url).startsWith("https://api.github.com/") && init?.method === "POST") return Response.json({ number: 7 });
    if (String(url).startsWith("https://www.googleapis.com/") && init?.method === "PUT") return new Response(null, { status: 404 });
    return new Response(null, { status: 204 });
  };
  const shared = { includeTitle: false, connectionId: "connection", revision: 1, taskId: "task", externalId: null, credentials: { access: "fixture", webhook: "https://hooks.slack.com/services/T/B/mock" }, task: { id: "task", title: "Private title", status: "TODO", dueDate: new Date("2026-12-22") } };
  await syncTask({ ...shared, provider: "slack", destination: "" }, request);
  await syncTask({ ...shared, provider: "teams", destination: "12345678-abcd-1234-abcd-123456789012/19:test@thread.tacv2" }, request);
  const eventID = await syncTask({ ...shared, provider: "google", destination: "primary" }, request);
  assert.ok(eventID);
  await syncTask({ ...shared, provider: "google", destination: "primary", externalId: eventID, task: null }, request);
  assert.equal(await syncTask({ ...shared, provider: "github", destination: "owner/repo" }, request), "7");
  await syncTask({ ...shared, provider: "github", destination: "owner/repo", externalId: "7", task: null }, request);
  assert.equal(calls.length, 7);
  assert.match(calls[0].url, /^https:\/\/hooks.slack.com\//);
  assert.match(calls[1].url, /^https:\/\/graph.microsoft.com\//);
  assert.deepEqual(calls[3].body.end, { date: "2026-12-23" });
  assert.equal(calls[4].method, "DELETE");
  assert.equal(calls[6].body.state, "closed");
  assert.doesNotMatch(JSON.stringify(calls), /Private title/);
});
