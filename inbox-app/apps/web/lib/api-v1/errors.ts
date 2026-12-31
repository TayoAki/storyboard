/**
 * Every error the developer API can answer with. One shape for all of them:
 *   { "error": { "code": "...", "message": "...", "requestId": "req_..." } }
 * `code` is stable and meant for programs; `message` is for people and may
 * change. Validation errors add `issues`: one entry per problem, with the
 * path of the field.
 */
export const API_ERRORS = {
  missing_credentials: { status: 401, about: "No Authorization header. Send “Authorization: Bearer <your key>”." },
  malformed_credentials: { status: 401, about: "The Authorization header is not “Bearer” followed by a key from the developers screen." },
  invalid_key: { status: 401, about: "No such key." },
  key_revoked: { status: 401, about: "The key was revoked or replaced." },
  key_expired: { status: 401, about: "The key is past its expiry date." },
  insufficient_scope: { status: 403, about: "The key is not allowed to do this. The message names the scope it needs." },
  not_permitted: { status: 403, about: "The person who made the key may not do this in the mailbox, because of their role or because someone else has to approve it. A key can never do more than its maker." },
  rule_locked: { status: 403, about: "An admin of the team has locked this rule (or, for a reorder, some rule), so only an admin's key can change it." },
  not_found: { status: 404, about: "Nothing with that id in this account." },
  validation_failed: { status: 400, about: "The request was understood but refused. `issues` lists each problem with the path of its field." },
  invalid_json: { status: 400, about: "The body is not JSON." },
  unsupported_media_type: { status: 415, about: "A body must be sent as application/json." },
  payload_too_large: { status: 413, about: "The body is larger than 256 KB." },
  invalid_cursor: { status: 400, about: "The cursor did not come from this list." },
  recipient_not_editable: { status: 400, about: "An approval may change the subject and body of an email, never who receives it." },
  invalid_idempotency_key: { status: 400, about: "An Idempotency-Key is 1 to 200 printable characters." },
  idempotency_key_reused: { status: 422, about: "This Idempotency-Key was already used for a different request." },
  idempotency_in_progress: { status: 409, about: "The first request with this Idempotency-Key is still running. Try again shortly." },
  name_taken: { status: 409, about: "Another rule already has that name." },
  managed_rule: { status: 409, about: "The app keeps this rule itself (blocked senders, the cold-email filter). It can be switched on or off, moved or deleted, but not rewritten." },
  stale_rule_list: { status: 409, about: "A reorder must name every rule exactly once; the list of rules has changed." },
  not_waiting: { status: 409, about: "The action is no longer waiting for approval." },
  not_scheduled: { status: 409, about: "The action is not waiting to run: it has already run, was cancelled, or still needs approval." },
  not_undoable: { status: 409, about: "The action cannot be undone: it has not run, was already undone, or is an email that was sent." },
  rate_limited: { status: 429, about: "Too many requests this minute. Retry-After says how long to wait." },
  internal_error: { status: 500, about: "Something went wrong on our side. Quote the requestId when reporting it." },
} as const;

export type ApiErrorCode = keyof typeof API_ERRORS;
export type ApiIssue = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    public code: ApiErrorCode,
    message?: string,
    public issues?: ApiIssue[],
  ) {
    super(message ?? API_ERRORS[code].about);
    this.name = "ApiError";
  }
  get status(): number {
    return API_ERRORS[this.code].status;
  }
}

export const errorBody = (error: ApiError, requestId: string) => ({
  error: { code: error.code, message: error.message, requestId, ...(error.issues ? { issues: error.issues } : {}) },
});
