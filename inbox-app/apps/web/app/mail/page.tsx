import { getDb, listMailThreads, mailReaderFor } from "@app/db";
import { Suspense } from "react";
import { MailClient } from "@/components/mail/MailClient";
import { filtersFromParams, filtersKey, type ThreadPage } from "@/components/mail/types";
import { Skeleton, WidePage } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mail · Inbox app" };

/**
 * The mail client's reading side. The view, label, search and open
 * conversation live in the address (/mail?view=sent&q=invoice&thread=…), so a
 * list can be bookmarked and Back works. The first page is read here; after
 * that the screen pages, searches and refreshes through /api/mail.
 */
export default async function MailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const account = await currentAccount();
  if (!account) return null;
  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(raw)) {
    const text = Array.isArray(value) ? value[0] : value;
    if (text) params.set(name, text);
  }
  const filters = filtersFromParams(params);

  let page: ThreadPage | null = null;
  let labels: string[] = [];
  let error: string | null = null;
  try {
    const db = getDb();
    const reader = mailReaderFor(db, account);
    const [threads, found] = await Promise.all([
      listMailThreads(db, account, { view: filters.view, label: filters.label, query: filters.q, unreadOnly: filters.unread, limit: 50 }, reader),
      reader.listLabels(),
    ]);
    // Through JSON, so the browser gets the same shapes the API gives it (dates as text).
    page = JSON.parse(JSON.stringify(threads)) as ThreadPage;
    labels = found.map((label) => label.name);
  } catch (cause) {
    console.error("[mail] could not read the mailbox", cause);
    error = "The mailbox could not be read just now. Check that it is connected, then try again.";
  }

  return (
    <WidePage>
      <Suspense fallback={<Skeleton lines={8} />}>
        <MailClient key={account.id} mailbox={account.id} initial={{ key: filtersKey(filters), page, error }} labels={labels} sandbox={account.provider === "sandbox"} />
      </Suspense>
    </WidePage>
  );
}
