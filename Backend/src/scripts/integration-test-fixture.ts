// Imported only by the dashboard test server after it checks its isolated database.
export function installIntegrationTestFixture() {
  process.env.INTEGRATION_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString("base64");
  for (const name of ["SLACK", "GOOGLE", "GITHUB", "TEAMS"]) {
    process.env[`INTEGRATION_${name}_CLIENT_ID`] = "fixture-client";
    process.env[`INTEGRATION_${name}_CLIENT_SECRET`] = "fixture-client-secret";
  }
  const actual = globalThis.fetch;
  let teamsFailed = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return actual(input, init);
    if (["slack.com", "oauth2.googleapis.com", "github.com", "login.microsoftonline.com"].includes(url.hostname)) {
      const fields = init?.body;
      if (!(fields instanceof URLSearchParams) || fields.get("client_secret") !== "fixture-client-secret") return Response.json({}, { status: 400 });
      if (url.hostname === "oauth2.googleapis.com" && fields.get("grant_type") === "refresh_token") {
        if (fields.get("refresh_token") !== "fixture-refresh") return Response.json({}, { status: 400 });
        return Response.json({ access_token: "fixture-refreshed-access", expires_in: 3600 });
      }
      if (url.hostname !== "slack.com" && fields.get("code_verifier")?.length !== 43) return Response.json({}, { status: 400 });
      return Response.json({ access_token: "fixture-provider-access", refresh_token: "fixture-refresh", expires_in: url.hostname === "oauth2.googleapis.com" ? 1 : 3600, ...(url.hostname === "slack.com" ? { incoming_webhook: { url: "https://hooks.slack.com/services/T1/B1/fixture" } } : {}) });
    }
    if (!["hooks.slack.com", "www.googleapis.com", "api.github.com", "graph.microsoft.com"].includes(url.hostname)) throw new Error("Unexpected external test request");
    if (String(init?.body).includes("Restricted task title") || String(init?.body).includes("Restricted description")) return new Response(null, { status: 400 });
    if (url.hostname === "graph.microsoft.com" && !teamsFailed) { teamsFailed = true; return new Response(null, { status: 503 }); }
    if (url.hostname === "www.googleapis.com" && new Headers(init?.headers).get("Authorization") !== "Bearer fixture-refreshed-access") return new Response(null, { status: 401 });
    if (url.hostname === "www.googleapis.com" && init?.method === "PUT") return new Response(null, { status: 404 });
    if (url.hostname === "api.github.com" && init?.method === "POST") return Response.json({ number: 42 }, { status: 201 });
    return new Response(null, { status: 204 });
  };
}
