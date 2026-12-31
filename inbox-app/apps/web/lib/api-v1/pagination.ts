import { ApiError } from "./errors";

export const PAGE_DEFAULT = 25;
export const PAGE_MAX = 100;

/** A cursor is opaque to callers: base64url of a small JSON array naming the last row read. */
export const encodeCursor = (parts: (string | number)[]) => Buffer.from(JSON.stringify(parts)).toString("base64url");

export function decodeCursor(cursor: string, shape: ("string" | "number")[]): (string | number)[] {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (Array.isArray(parsed) && parsed.length === shape.length && parsed.every((part, index) => typeof part === shape[index])) return parsed;
  } catch {
    // Falls through to the error below.
  }
  throw new ApiError("invalid_cursor");
}

/** `limit` (1 to 100, default 25) and `cursor` from the query string. */
export function readPage(query: URLSearchParams): { limit: number; cursor: string | null } {
  const raw = query.get("limit");
  let limit = PAGE_DEFAULT;
  if (raw !== null) {
    limit = Number(raw);
    if (!/^\d{1,3}$/.test(raw) || limit < 1 || limit > PAGE_MAX) throw new ApiError("validation_failed", `limit must be a whole number from 1 to ${PAGE_MAX}.`, [{ path: "limit", message: `Send a whole number from 1 to ${PAGE_MAX}.` }]);
  }
  const cursor = query.get("cursor");
  if (cursor !== null && (cursor.length === 0 || cursor.length > 600)) throw new ApiError("invalid_cursor");
  return { limit, cursor };
}

/** The body of a list answer. */
export const pageBody = <T>(data: T[], nextCursor: string | null) => ({ data, nextCursor, hasMore: nextCursor !== null });

/**
 * Pages through rows already in memory (rules, senders: small, bounded lists).
 * `keyOf` gives each row's place in the order as a tuple; `compare` orders two
 * tuples. Rows at or before the cursor are skipped, so a row added or removed
 * elsewhere never repeats or hides another.
 */
export function pageInMemory<T>(
  rows: T[],
  page: { limit: number; cursor: string | null },
  keyOf: (row: T) => (string | number)[],
  shape: ("string" | "number")[],
  compare: (a: (string | number)[], b: (string | number)[]) => number,
): { data: T[]; nextCursor: string | null } {
  const sorted = [...rows].sort((a, b) => compare(keyOf(a), keyOf(b)));
  const after = page.cursor ? decodeCursor(page.cursor, shape) : null;
  const rest = after ? sorted.filter((row) => compare(keyOf(row), after) > 0) : sorted;
  const data = rest.slice(0, page.limit);
  return { data, nextCursor: rest.length > page.limit ? encodeCursor(keyOf(data[data.length - 1]!)) : null };
}
