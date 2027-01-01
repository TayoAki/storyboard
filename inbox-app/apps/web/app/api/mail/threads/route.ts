import { getDb, listCategoryThreads, listMailThreads, listTabThreads } from "@app/db";
import { NextResponse } from "next/server";
import { devAccessDenied, requireAccount } from "@/lib/account";
import { mailError, parseListParams } from "../_lib";

export const dynamic = "force-dynamic";

/** One page of conversations for a view, label, search and unread filter. Read-only. */
export async function GET(request: Request) {
  const denied = devAccessDenied();
  if (denied) return denied;
  const input = parseListParams(new URL(request.url).searchParams);
  if (!input) return NextResponse.json({ error: "That view or filter is not valid." }, { status: 400 });
  try {
    const account = await requireAccount();
    // The mailbox is named so a tab still showing another one (switched elsewhere) can tell.
    const { tab, category, ...list } = input;
    const page = category ? await listCategoryThreads(getDb(), account, category, list) : tab ? await listTabThreads(getDb(), account, tab, list) : await listMailThreads(getDb(), account, list);
    if (!page) return NextResponse.json({ error: category ? "This category does not exist any more." : "This inbox tab does not exist any more." }, { status: 404 });
    return NextResponse.json({ ...page, mailbox: account.id }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return mailError(error);
  }
}
