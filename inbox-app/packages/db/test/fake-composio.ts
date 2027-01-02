import { composioApps, type CatalogueApp } from "../src";

/** Stands in for Composio. Keeps accounts and sign-in settings in memory and notes every request. */
export function fakeComposio() {
  const seen: { method: string; path: string; body: any; raw: string }[] = [];
  const accounts = new Map<string, { id: string; user_id: string; toolkit: { slug: string }; status: string }>();
  let made = 0;
  const configs: { id: string; name: string; status: string; toolkit: { slug: string } }[] = [];
  const toolkits: any[] = [
    { slug: "slack", name: "Slack", auth_schemes: ["OAUTH2"], composio_managed_auth_schemes: ["OAUTH2"], meta: { description: "Team chat", tools_count: 2, categories: [{ name: "Communication" }], logo: "https://logos.composio.dev/api/slack" } },
    { slug: "stripe", name: "Stripe", auth_schemes: ["API_KEY"], meta: { description: "Payments", tools_count: 2, categories: [], logo: "https://evil.example.com/x.png" } },
    { slug: "xero", name: "Xero", auth_schemes: ["OAUTH2"], meta: { description: "Books", tools_count: 2, categories: [] } },
    { slug: "hackernews", name: "Hacker News", no_auth: true, auth_schemes: ["NO_AUTH"], meta: { description: "News", tools_count: 2, categories: [] } },
    ...["googledrive", "one_drive", "microsoft_teams"].map((slug) => ({ slug, name: slug, auth_schemes: ["OAUTH2"], composio_managed_auth_schemes: ["OAUTH2"], meta: { description: slug, tools_count: 2, categories: [] } })),
    { slug: "composio", name: "Composio", no_auth: true, meta: { description: "Everything", tools_count: 9 } },
  ];
  const schema = { type: "object", required: ["text"], properties: { text: { type: "string" }, count: { type: "integer" } } };
  const actions = (slug: string) => [
    { slug: `${slug.toUpperCase()}_LIST_ITEMS`, name: "List items", description: "Find items", tags: ["readOnlyHint", "important"], toolkit: { slug }, input_parameters: { type: "object", properties: { text: { type: "string" } } }, version: "v1" },
    { slug: `${slug.toUpperCase()}_SEND_MESSAGE`, name: "Send a message", description: "Posts text", tags: ["createHint"], toolkit: { slug }, input_parameters: schema, version: "v1" },
  ];
  const world = { stored: [] as string[], toolkits, run: (_name: string, _body: any): { status: number; json: any } => ({ status: 200, json: { successful: true, data: { said: "ok" } } }), accounts, configs, seen, actions };
  const answer = (status: number, json: unknown) => new Response(JSON.stringify(json), { status });
  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/api/v3.1", "");
    const method = init.method ?? "GET";
    const raw = typeof init.body === "string" ? init.body : "";
    const body = raw ? JSON.parse(raw) : undefined;
    seen.push({ method, path: path + url.search, body, raw });
    if (path === "/toolkits") return answer(200, { items: world.toolkits });
    if (path.startsWith("/toolkits/")) return answer(200, { auth_config_details: [{ mode: "OAUTH2", fields: { auth_config_creation: { required: [{ name: "client_id", displayName: "Client id" }, { name: "client_secret", displayName: "Client secret" }], optional: [] } } }] });
    if (path === "/auth_configs" && method === "GET") return answer(200, { items: configs.filter((entry) => entry.toolkit.slug === url.searchParams.get("toolkit_slug")) });
    if (path === "/auth_configs") {
      const made = { id: `ac_${configs.length + 1}`, name: body.auth_config.name, status: "ENABLED", toolkit: body.toolkit };
      configs.push(made);
      return answer(201, { auth_config: made });
    }
    if (path === "/connected_accounts/link") {
      const id = `ca_${++made}`; // never used twice, as with the real one
      accounts.set(id, { id, user_id: body.user_id, toolkit: configs.find((entry) => entry.id === body.auth_config_id)!.toolkit, status: "INITIATED" });
      return answer(201, { redirect_url: `https://connect.composio.dev/link/${id}`, connected_account_id: id });
    }
    if (path.startsWith("/connected_accounts/")) {
      const held = accounts.get(path.split("/")[2]!);
      if (!held) return answer(404, { error: { message: "Not found" } });
      if (method === "DELETE") accounts.delete(held.id);
      return answer(200, held);
    }
    if (path === "/files/upload/request") return answer(200, { key: `s3/${body.filename}`, new_presigned_url: "https://bucket.r2.cloudflarestorage.com/put" });
    if (url.hostname === "bucket.r2.cloudflarestorage.com") { world.stored.push(Buffer.from(init.body as Uint8Array).toString()); return new Response(null, { status: 200 }); }
    if (path === "/tools") return answer(200, { items: world.actions(url.searchParams.get("toolkit_slug")!) });
    if (path.startsWith("/tools/execute/")) {
      const { status, json } = world.run(path.split("/")[3]!, body);
      return answer(status, json);
    }
    return answer(404, {});
  };
  return { ...world, world, fetch, client: composioApps({ apiKey: "k", fetch: fetch as never }), activate: (id: string) => { accounts.get(id)!.status = "ACTIVE"; } };
}
export type FakeComposio = ReturnType<typeof fakeComposio>;
export type { CatalogueApp };
