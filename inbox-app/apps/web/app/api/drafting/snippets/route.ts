import { renderSavedReply } from "@app/core";
import { createSavedReply, getDb, getWritingProfile, listSavedReplies } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { limitResponse, readBody, replyJson, replySchema } from "../shared";

/**
 * The account's saved replies, in the user's order.
 *
 * Contract: `{ snippets: [{ id, title, body, ... }] }`. `body` is the text as
 * the user wrote it, placeholders included.
 *
 * Optional query: `q` (search), `archived=only|include`, and `for=<name>`:
 * the other person's name, to also get `filled`, the body with placeholders
 * filled in. The name is treated as hostile (it comes from someone's email):
 * only a plain name survives, otherwise the reply greets "there".
 */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const account = await requireAccount();
  const url = new URL(request.url);
  const archived = url.searchParams.get("archived");
  const replies = await listSavedReplies(getDb(), account.id, {
    query: url.searchParams.get("q")?.slice(0, 100) ?? undefined,
    archived: archived === "only" || archived === "include" ? archived : "exclude",
  });
  const name = url.searchParams.get("for");
  if (name === null) return NextResponse.json({ snippets: replies.map(replyJson) });
  const profile = await getWritingProfile(getDb(), account.id);
  return NextResponse.json({
    snippets: replies.map((reply) => ({ ...replyJson(reply), filled: renderSavedReply(reply.body, { name: name.slice(0, 200), myName: profile.yourName, myCompany: profile.company }) })),
  });
}

export async function POST(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const body = await readBody(request, replySchema);
  if (body.error) return body.error;
  try {
    return NextResponse.json({ snippet: replyJson(await createSavedReply(getDb(), (await requireAccount()).id, body.data)) });
  } catch (error) {
    return limitResponse(error);
  }
}
