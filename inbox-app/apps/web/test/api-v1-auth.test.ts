import { MAX_API_KEYS, verifyApiKey, type Db } from "@app/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as account } from "@/app/api/v1/account/route";
import { POST as createRule, GET as listRules } from "@/app/api/v1/rules/route";
import { POST as approve } from "@/app/api/v1/review/[id]/approve/route";
import { DELETE as revokeRoute, PATCH as renameRoute } from "@/app/api/developers/keys/[id]/route";
import { GET as requestsRoute } from "@/app/api/developers/keys/[id]/requests/route";
import { POST as rotateRoute } from "@/app/api/developers/keys/[id]/rotate/route";
import { GET as keysRoute, POST as createKeyRoute } from "@/app/api/developers/keys/route";
import { api, errorCode, makeKey } from "./api-v1-helpers";
import { ACCOUNT, OTHER, OWNER, VALID_RULE, addAction, call, reset, setupDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await setupDb(); });
beforeEach(() => reset(db));
afterAll(() => db.close());

describe("authentication", () => {
  it("refuses a request with no key, in the one error shape", async () => {
    const result = await api(account, null);
    expect(result.status).toBe(401);
    expect(result.json).toEqual({ error: { code: "missing_credentials", message: expect.any(String), requestId: expect.stringMatching(/^req_/) } });
    expect(result.headers.get("x-request-id")).toBe(result.json.error.requestId);
    expect(result.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("refuses malformed credentials", async () => {
    const { token } = await makeKey(db);
    for (const authorization of ["Basic abc", "Bearer", "Bearer not-a-key", `Token ${token}`, `Bearer ${token} extra`, `Bearer ${token.slice(0, -1)}`]) {
      const result = await call(account, { headers: { authorization } });
      expect(result.status, authorization).toBe(401);
      expect(errorCode(result), authorization).toBe("malformed_credentials");
    }
  });

  it("refuses a well-formed key that does not exist, and one with a wrong secret", async () => {
    const { token } = await makeKey(db);
    const flipped = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    const otherPrefix = `ibx_0000000000_${token.slice(15)}`;
    for (const candidate of [flipped, otherPrefix]) {
      const result = await api(account, candidate);
      expect(result.status).toBe(401);
      expect(errorCode(result)).toBe("invalid_key");
    }
    expect((await verifyApiKey(db, token)).ok).toBe(true);
  });

  it("does not accept a session-less request just because the web app would: /api/v1 only knows keys", async () => {
    // The web routes act as the oldest account without credentials (until sign-in exists). The API must not.
    expect((await call(listRules)).status).toBe(401);
  });

  it("refuses a revoked key and an expired key", async () => {
    const revoked = await makeKey(db);
    await db.query("update api_keys set revoked_at = now() where id = $1", [revoked.id]);
    const first = await api(account, revoked.token);
    expect([first.status, errorCode(first)]).toEqual([401, "key_revoked"]);

    const expired = await makeKey(db);
    await db.query("update api_keys set expires_at = now() - interval '1 second' where id = $1", [expired.id]);
    const second = await api(account, expired.token);
    expect([second.status, errorCode(second)]).toEqual([401, "key_expired"]);
  });

  it("refuses the wrong scope, and names the one needed", async () => {
    const readOnly = await makeKey(db, ACCOUNT, ["read"]);
    const create = await api(createRule, readOnly.token, { body: VALID_RULE });
    expect([create.status, errorCode(create)]).toEqual([403, "insufficient_scope"]);
    expect(create.json.error.message).toContain("rules:write");
    expect(await db.query("select 1 from rules")).toHaveLength(0);

    const { actionId } = await addAction(db, ACCOUNT);
    const rulesOnly = await makeKey(db, ACCOUNT, ["rules:write"]);
    const decide = await api(approve, rulesOnly.token, { params: { id: actionId }, body: {} });
    expect([decide.status, errorCode(decide)]).toEqual([403, "insufficient_scope"]);
    // A write scope does not include reading.
    expect((await api(listRules, rulesOnly.token)).status).toBe(403);
    expect((await db.query("select status from actions_log where id = $1", [actionId]))[0].status).toBe("awaiting_approval");
  });

  it("stores only a hash, counts uses, and exposes neither tokens nor provider ids on the account", async () => {
    const { id, token } = await makeKey(db);
    await db.query("update mail_accounts set external_id = 'conn_secret_123' where id = $1", [ACCOUNT]);
    const result = await api(account, token);
    expect(result.status).toBe(200);
    expect(result.json.data).toMatchObject({ id: ACCOUNT, email: OWNER, provider: "sandbox", key: { id, scopes: ["read", "rules:write", "review:write"] } });
    expect(result.text).not.toContain("conn_secret_123");
    expect(result.text).not.toContain(token);
    const [row] = await db.query("select * from api_keys where id = $1", [id]);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(Number(row.use_count)).toBe(1);
    expect(row.last_used_at).toBeTruthy();
  });
});

describe("rate limiting", () => {
  it("counts per key in Postgres, sends the headers, and refuses past the limit", async () => {
    const limited = await makeKey(db);
    const other = await makeKey(db);
    await db.query("update api_keys set rate_limit = 3 where id = $1", [limited.id]);
    for (const remaining of [2, 1, 0]) {
      const result = await api(account, limited.token);
      expect(result.status).toBe(200);
      expect(result.headers.get("ratelimit-limit")).toBe("3");
      expect(result.headers.get("ratelimit-remaining")).toBe(String(remaining));
      expect(Number(result.headers.get("ratelimit-reset"))).toBeGreaterThan(0);
    }
    const refused = await api(account, limited.token);
    expect([refused.status, errorCode(refused)]).toEqual([429, "rate_limited"]);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("ratelimit-remaining")).toBe("0");
    // Another key of the same account has its own count.
    expect((await api(account, other.token)).status).toBe(200);
    // A new minute starts the count again.
    await db.query("update api_rate_windows set window_start = window_start - interval '1 minute' where key_id = $1", [limited.id]);
    expect((await api(account, limited.token)).status).toBe(200);
  });
});

describe("managing keys (signed-in routes)", () => {
  it("creates a key, shows it once, and lists it without the secret", async () => {
    for (const body of [{}, { name: "", scopes: ["read"] }, { name: "x", scopes: [] }, { name: "x", scopes: ["admin"] }, { name: "x", scopes: ["read"], expiresAt: "tomorrow" }]) {
      expect((await call(createKeyRoute, { body })).status).toBe(400);
    }
    expect((await call(createKeyRoute, { body: { name: "x", scopes: ["read"], expiresAt: new Date(Date.now() - 1000).toISOString() } })).status).toBe(400);

    const made = await call(createKeyRoute, { body: { name: "Reporting script", scopes: ["read"], expiresAt: new Date(Date.now() + 86_400_000).toISOString() } });
    expect(made.status).toBe(200);
    expect(made.json.token).toMatch(/^ibx_[0-9a-f]{10}_/);
    expect(made.json.key).toMatchObject({ name: "Reporting script", scopes: ["read"], state: "active", useCount: 0 });
    expect(made.json.token.startsWith(made.json.key.prefix)).toBe(true);
    expect((await api(account, made.json.token)).status).toBe(200);

    const listed = await call(keysRoute);
    expect(listed.json.keys).toHaveLength(1);
    expect(listed.text).not.toContain(made.json.token);
    expect(listed.json.keys[0].useCount).toBe(1);
  });

  it("caps the number of keys for an account; revoked keys do not count", async () => {
    for (let index = 0; index < MAX_API_KEYS; index++) await makeKey(db, ACCOUNT, ["read"], `Key ${index}`);
    const refused = await call(createKeyRoute, { body: { name: "One too many", scopes: ["read"] } });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toContain(String(MAX_API_KEYS));
    const [first] = (await call(keysRoute)).json.keys;
    expect((await call(rotateRoute, { params: { id: first.id } })).status).toBe(200); // replacing one keeps the total
    const active = (await call(keysRoute)).json.keys.filter((key: any) => key.state === "active");
    expect(active).toHaveLength(MAX_API_KEYS);
    expect((await call(revokeRoute, { params: { id: active[3].id }, method: "DELETE" })).status).toBe(200);
    expect((await call(createKeyRoute, { body: { name: "Fits now", scopes: ["read"] } })).status).toBe(200);
    // The other account is not affected by this account's count.
    await makeKey(db, OTHER);
  });

  it("revokes, renames and rotates only the account's own keys", async () => {
    const mine = await makeKey(db);
    const theirs = await makeKey(db, OTHER);
    for (const [handler, options] of [[revokeRoute, { method: "DELETE" }], [rotateRoute, {}], [renameRoute, { method: "PATCH", body: { name: "Mine now" } }], [requestsRoute, {}]] as const) {
      expect((await call(handler, { ...options, params: { id: theirs.id } })).status).toBe(404);
      expect((await call(handler, { ...options, params: { id: "key_missing" } })).status).toBe(404);
    }
    expect((await api(account, theirs.token)).json.data.id).toBe(OTHER);

    expect((await call(renameRoute, { method: "PATCH", params: { id: mine.id }, body: { name: " " } })).status).toBe(400);
    expect((await call(renameRoute, { method: "PATCH", params: { id: mine.id }, body: { name: "Deploy script" } })).status).toBe(200);

    const rotated = await call(rotateRoute, { params: { id: mine.id } });
    expect(rotated.status).toBe(200);
    expect(rotated.json.key).toMatchObject({ name: "Deploy script", rotatedFrom: mine.id, state: "active" });
    expect(errorCode(await api(account, mine.token))).toBe("key_revoked");
    expect((await api(account, rotated.json.token)).status).toBe(200);
    expect((await call(rotateRoute, { params: { id: mine.id } })).status).toBe(409);

    expect((await call(revokeRoute, { method: "DELETE", params: { id: rotated.json.key.id } })).status).toBe(200);
    expect((await call(revokeRoute, { method: "DELETE", params: { id: rotated.json.key.id } })).status).toBe(409);
    expect(errorCode(await api(account, rotated.json.token))).toBe("key_revoked");
  });

  it("logs each request of a key without bodies, refusals included", async () => {
    const { id, token } = await makeKey(db, ACCOUNT, ["read"]);
    await api(account, token, { url: "/api/v1/account" });
    await api(createRule, token, { url: "/api/v1/rules", body: { ...VALID_RULE, name: "Secret plans" } });
    const log = await call(requestsRoute, { params: { id } });
    expect(log.status).toBe(200);
    expect(log.json.requests.map((row: any) => [row.method, row.path, row.status, row.errorCode])).toEqual([
      ["POST", "/api/v1/rules", 403, "insufficient_scope"],
      ["GET", "/api/v1/account", 200, null],
    ]);
    expect(log.json.requests[0].durationMs).toBeGreaterThanOrEqual(0);
    expect(log.text).not.toContain("Secret plans");
    expect((await call(requestsRoute, { params: { id }, url: "/?limit=0" })).status).toBe(400);
  });
});
