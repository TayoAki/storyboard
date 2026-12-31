import { createHash, randomUUID } from "node:crypto";
import { may, refusal, scopeNeed } from "@app/core";
import {
  abandonIdempotent, asRuleActor, beginIdempotent, finishIdempotent, getAccount, getDb, isRuleLocked, isRuleRefused, logApiRequest, pruneApiRecords, ruleLockProblem, takeApiRateLimit, verifyApiKey,
  withActor, type Actor, type ApiKey, type ApiScope, type Db, type MailAccount, type RateLimitState,
} from "@app/db";
import type { z } from "zod";
import { ruleTouched } from "../auth/access";
import { ApiError, errorBody, type ApiIssue } from "./errors";

/**
 * The frame around every /api/v1 route: Bearer-key authentication, the
 * per-key rate limit, the scope check, JSON bodies, Idempotency-Key on
 * writes, one error shape, and the request log. A route supplies only what it
 * does. Nothing here reads a session cookie: a key is the only way in.
 */

export const MAX_BODY_BYTES = 256 * 1024;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,200}$/;

export type ApiContext = {
  db: Db;
  key: ApiKey;
  /** The person who made the key, with their role today. Everything the request does is done as them. */
  actor: Actor;
  account: MailAccount;
  requestId: string;
  query: URLSearchParams;
  params: Record<string, string>;
  /** The parsed JSON body of a write; undefined when none was sent. */
  body: unknown;
};

/** What a route answers with. `resource` names what a write changed, for the request log. */
export type ApiResult = { status?: number; body: unknown; resource?: string };
export const ok = (data: unknown, extra: { status?: number; resource?: string } = {}): ApiResult => ({ body: { data }, ...extra });

type RouteContext = { params: Promise<Record<string, string>> };
export type ApiRoute = ((request: Request, context: RouteContext) => Promise<Response>) & { scope: ApiScope };

/** Check a body or a query against a schema; a failure becomes one validation error listing every problem. */
export function parseWith<T extends z.ZodType>(schema: T, input: unknown, summary?: string): z.output<T> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const issues: ApiIssue[] = parsed.error.issues.map((entry) => ({ path: entry.path.join("."), message: entry.message }));
  throw new ApiError("validation_failed", summary ?? [...new Set(issues.map((entry) => entry.message))].join(" "), issues);
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}

const rateHeaders = (rate: RateLimitState): Record<string, string> => ({
  "ratelimit-limit": String(rate.limit),
  "ratelimit-remaining": String(rate.remaining),
  "ratelimit-reset": String(rate.resetSeconds),
  ...(rate.allowed ? {} : { "retry-after": String(rate.resetSeconds) }),
});

async function authenticate(db: Db, request: Request): Promise<{ key: ApiKey; actor: Actor }> {
  const header = request.headers.get("authorization");
  if (!header) throw new ApiError("missing_credentials");
  const match = /^Bearer +(\S+)$/i.exec(header.trim());
  if (!match) throw new ApiError("malformed_credentials");
  const check = await verifyApiKey(db, match[1]!);
  if (check.ok) return check;
  throw new ApiError(check.reason === "malformed" ? "malformed_credentials" : check.reason === "revoked" ? "key_revoked" : check.reason === "expired" ? "key_expired" : "invalid_key");
}

async function readBody(request: Request): Promise<{ text: string; value: unknown }> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) throw new ApiError("payload_too_large");
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw new ApiError("payload_too_large");
  if (text.trim() === "") return { text: "", value: undefined };
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) throw new ApiError("unsupported_media_type");
  try {
    return { text, value: JSON.parse(text) };
  } catch {
    throw new ApiError("invalid_json");
  }
}

/**
 * Build a route handler. `scope` is what the key must be allowed to do;
 * `run` does the work and may throw ApiError.
 */
export function endpoint(scope: ApiScope, run: (context: ApiContext) => Promise<ApiResult>): ApiRoute {
  const route = async (request: Request, context: RouteContext): Promise<Response> => {
    const started = performance.now();
    const requestId = `req_${randomUUID()}`;
    const url = new URL(request.url);
    const db = getDb();
    const headers: Record<string, string> = { "x-request-id": requestId };
    let key: ApiKey | null = null;
    let idem: { keyId: string; idemKey: string } | null = null;
    let status = 500;
    let body: unknown;
    let resource: string | undefined;
    let errorCode: string | undefined;

    try {
      const caller = await authenticate(db, request);
      const { actor } = caller;
      key = caller.key;
      const rate = await takeApiRateLimit(db, key);
      Object.assign(headers, rateHeaders(rate));
      if (!rate.allowed) throw new ApiError("rate_limited", `This key may make ${rate.limit} requests a minute. Try again in ${rate.resetSeconds} seconds.`);
      // The scopes here are already cut down to what the person who made the key may do.
      if (!key.scopes.includes(scope) && !may(actor, scopeNeed(scope))) throw new ApiError("not_permitted", `${refusal(actor, scopeNeed(scope))} A key can do no more than the person who made it.`);
      if (!key.scopes.includes(scope)) throw new ApiError("insufficient_scope", `This key does not have the “${scope}” scope. Make a key that does on the developers screen.`);
      const account = await getAccount(db, key.accountId);
      if (!account) throw new ApiError("invalid_key");

      const rule = ruleTouched(request.method, url.pathname);
      const locked = rule ? await ruleLockProblem(db, actor, rule === "all" ? undefined : rule) : null;
      if (locked) throw new ApiError("rule_locked", locked);

      const write = WRITE_METHODS.has(request.method);
      const sent = write ? await readBody(request) : { text: "", value: undefined };
      const idemKey = write ? request.headers.get("idempotency-key") : null;
      let replayed = false;
      if (idemKey !== null) {
        if (!IDEMPOTENCY_KEY.test(idemKey)) throw new ApiError("invalid_idempotency_key");
        const requestHash = createHash("sha256").update(`${request.method}\n${url.pathname}${url.search}\n${sent.text}`).digest("hex");
        const begun = await beginIdempotent(db, { keyId: key.id, idemKey, requestHash });
        if (begun.state === "mismatch") throw new ApiError("idempotency_key_reused");
        if (begun.state === "in_progress") throw new ApiError("idempotency_in_progress");
        if (begun.state === "replay") {
          status = begun.status;
          body = begun.response;
          replayed = true;
          headers["idempotency-replayed"] = "true";
        } else idem = { keyId: key.id, idemKey };
      }

      if (!replayed) {
        try {
          const acting = key;
          const params = await context.params;
          const result = await withActor(actor, () => run({ db: scope === "rules:write" ? asRuleActor(db, { kind: "api", label: acting.name }) : db, key: acting, actor, account, requestId, query: url.searchParams, params, body: sent.value }));
          status = result.status ?? 200;
          body = result.body;
          resource = result.resource;
        } catch (error) {
          // A refusal is an answer too: a retry with the same key gets the same refusal. Anything else is forgotten so the retry runs.
          if (!(error instanceof ApiError) || error.status >= 500) throw error;
          status = error.status;
          body = errorBody(error, requestId);
          errorCode = error.code;
        }
        if (idem) await finishIdempotent(db, { ...idem, status, response: body });
        idem = null;
      }
    } catch (error) {
      const known = error instanceof ApiError ? error : isRuleLocked(error) ? new ApiError("rule_locked") : isRuleRefused(error) ? new ApiError("not_permitted", error.message) : new ApiError("internal_error");
      if (known.status >= 500) console.error(`[api v1] ${requestId} ${request.method} ${url.pathname}`, error);
      if (idem) await abandonIdempotent(db, idem).catch(() => {});
      status = known.status;
      body = errorBody(known, requestId);
      errorCode = known.code;
      if (status === 401) headers["www-authenticate"] = 'Bearer realm="api"';
    }

    if (key) {
      // The log must never turn an answer into an error.
      await logApiRequest(db, { keyId: key.id, accountId: key.accountId, requestId, method: request.method, path: url.pathname, status, durationMs: performance.now() - started, resource, errorCode }).catch((error) => console.error("[api v1] request log", error));
      if (Math.random() < 0.01) void pruneApiRecords(db).catch(() => {});
    }
    return json(body, status, headers);
  };
  return Object.assign(route, { scope });
}
