import { API_KEY_MAX_LIFETIME_DAYS, API_LOG_RETENTION_DAYS, API_RATE_LIMIT_PER_MINUTE, IDEMPOTENCY_RETENTION_HOURS, MAX_API_KEYS } from "@app/db";
import { PAGE_DEFAULT, PAGE_MAX } from "../pagination";
import { BULK_MAX } from "../schemas";

/** The limits and the edges of the API, in one place: the documentation page and the OpenAPI document both print these. */

export const SCOPE_TEXT = {
  read: { label: "Read", about: "Rules, activity, the review queue, scheduled actions, senders, insights and the account." },
  "rules:write": { label: "Change rules", about: "Create, edit, turn on or off, reorder and delete rules." },
  "review:write": { label: "Act on the review queue", about: "Approve or reject waiting actions, cancel or move scheduled ones, and undo actions that can be undone." },
} as const;

export const LIMITS: { name: string; value: string }[] = [
  { name: "Requests", value: `${API_RATE_LIMIT_PER_MINUTE} a minute for each key, counted per calendar minute. Every answer carries RateLimit-Limit, RateLimit-Remaining and RateLimit-Reset (seconds); a refused request also carries Retry-After.` },
  { name: "Keys", value: `${MAX_API_KEYS} for each mailbox. Revoked keys do not count. A key can be set to expire, at most ${API_KEY_MAX_LIFETIME_DAYS} days ahead.` },
  { name: "Page size", value: `${PAGE_DEFAULT} by default, ${PAGE_MAX} at most (the limit parameter).` },
  { name: "Request body", value: "256 KB, JSON only." },
  { name: "Bulk review", value: `${BULK_MAX} items in one request.` },
  { name: "Idempotency keys", value: `Remembered for ${IDEMPOTENCY_RETENTION_HOURS} hours, separately for each API key.` },
  { name: "Request log", value: `Kept for ${API_LOG_RETENTION_DAYS} days: time, method, path, status and duration. Never a body.` },
];

export const OUT_OF_SCOPE: { title: string; why: string }[] = [
  { title: "Sending arbitrary email", why: "The API cannot compose or send a message. It can only approve an email a rule already prepared, and it can never change who that email goes to." },
  { title: "Reading message bodies", why: "The app does not keep the text of your mail, so there is nothing to read. Decisions carry the sender, the subject and what was done." },
  { title: "Setting up webhooks", why: "Webhooks to your own address are made on the Connected tools screens by a signed-in person, never by a key. Through the API you can follow what happens by reading the activity list with a cursor." },
  { title: "Approving a call to a connected tool", why: "That is only possible on the screen that shows exactly what would be sent, and to whom. The API can reject one." },
  { title: "Managing keys", why: "Keys are made, rotated and revoked on the developers screen by a signed-in person, never by another key." },
  { title: "Changing settings or the mailbox connection", why: "The account endpoint is read-only." },
];

export const GUIDE = [
  "Make a key on the developers screen and copy it when it is shown: it cannot be shown again.",
  "Send it with every request as “Authorization: Bearer <key>”. Requests and answers are JSON.",
  "Lists answer with data, nextCursor and hasMore. Pass nextCursor back as cursor until it is null.",
  "Send an Idempotency-Key header (any unique text, such as a UUID) with every POST, PUT, PATCH and DELETE. If the connection drops, send the same request with the same key: it takes effect once, and the retry gets the first answer with Idempotency-Replayed: true.",
  "Errors always look the same: error.code for your program, error.message for you, error.requestId to quote when asking for help.",
];
