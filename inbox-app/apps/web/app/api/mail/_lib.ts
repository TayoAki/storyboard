import { isMailNotFound, MAIL_VIEWS, type MailListInput } from "@app/db";
import { NextResponse } from "next/server";
import { z } from "zod";

/** What the list accepts, from the page's address or from the API's query string. */
export const listSchema = z.object({
  view: z.enum(MAIL_VIEWS).default("inbox"),
  label: z.string().trim().min(1).max(100).optional(),
  q: z.string().trim().max(500).optional(),
  unread: z.enum(["1"]).optional(),
  cursor: z.string().min(1).max(4000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

/** Reads list filters from search parameters. Null when one of them is not acceptable. */
export function parseListParams(params: URLSearchParams | Record<string, string | string[] | undefined>): MailListInput | null {
  const get = (name: string) => {
    const value = params instanceof URLSearchParams ? params.get(name) : params[name];
    const text = Array.isArray(value) ? value[0] : value;
    return text === null || text === undefined || text === "" ? undefined : text;
  };
  const parsed = listSchema.safeParse({ view: get("view"), label: get("label"), q: get("q"), unread: get("unread"), cursor: get("cursor"), limit: get("limit") });
  if (!parsed.success) return null;
  const { view, label, q, unread, cursor, limit } = parsed.data;
  return { view, label, query: q || undefined, unreadOnly: unread === "1", cursor, limit };
}

/** The answer for a mailbox read that failed: not found, a bad cursor, or the mailbox could not be reached. */
export function mailError(error: unknown): NextResponse {
  if (isMailNotFound(error)) return NextResponse.json({ error: "That conversation was not found in this mailbox." }, { status: 404 });
  if (error instanceof Error && /invalid cursor/i.test(error.message)) return NextResponse.json({ error: "That page of results is no longer available. Reload the list." }, { status: 400 });
  console.error("[mail] mailbox read failed", error);
  return NextResponse.json({ error: "The mailbox could not be read just now. Try again in a moment." }, { status: 502 });
}
