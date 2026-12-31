import { getAccount, getDb, getMailboxForUser, listMailThreads } from "@app/db";
import { NextResponse } from "next/server";
import { refuse } from "@/components/compose/server";
import { currentUser, devAccessDenied, notSignedIn } from "@/lib/account";
import { mailError } from "../_lib";

export const dynamic = "force-dynamic";

/**
 * One page of one mailbox's inbox, for the screen that shows all mailboxes
 * together. Each mailbox is asked for by itself, and whether this person may
 * see it is looked up for that one, so nothing is ever read across them.
 */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const user = await currentUser();
  if (!user) return notSignedIn();
  const query = new URL(request.url).searchParams;
  const db = getDb();
  const mailbox = await getMailboxForUser(db, user.id, (query.get("box") ?? "").slice(0, 100));
  const account = mailbox && (await getAccount(db, mailbox.id));
  if (!account) return refuse(404, "That mailbox was not found.");
  if (account.status !== "active") return refuse(409, "This mailbox is not connected.");
  try {
    return NextResponse.json(await listMailThreads(db, account, { view: "inbox", cursor: query.get("cursor")?.slice(0, 4000) || undefined, limit: 30 }), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
