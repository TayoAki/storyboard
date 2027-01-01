import { getDb, listCategories, listCategoryThreads, listMailTabs, listMailThreads, listTabThreads, mailReaderFor } from "@app/db";
import { myPreferences } from "@/components/mail/server";
import { Suspense } from "react";
import { MailClient } from "@/components/mail/MailClient";
import { MailPrefsProvider } from "@/components/mail/MailPrefs";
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
  const db = getDb();
  const [preferences, tabs, categories] = await Promise.all([myPreferences(), listMailTabs(db, account.id), listCategories(db, account.id)]);
  try {
    const reader = mailReaderFor(db, account);
    const [threads, found] = await Promise.all([
      filters.category
        ? listCategoryThreads(db, account, filters.category, { view: filters.view, query: filters.q, unreadOnly: filters.unread, limit: 50 }, reader)
        : filters.tab
        ? listTabThreads(db, account, filters.tab, { query: filters.q, unreadOnly: filters.unread, limit: 50 }, reader)
        : listMailThreads(db, account, { view: filters.view, label: filters.label, query: filters.q, unreadOnly: filters.unread, limit: 50 }, reader),
      reader.listLabels(),
    ]);
    // Through JSON, so the browser gets the same shapes the API gives it (dates as text).
    if (!threads) error = filters.category ? "This category does not exist any more." : "This inbox tab does not exist any more.";
    else page = JSON.parse(JSON.stringify(threads)) as ThreadPage;
    labels = found.map((label) => label.name);
  } catch (cause) {
    console.error("[mail] could not read the mailbox", cause);
    error = "The mailbox could not be read just now. Check that it is connected, then try again.";
  }

  return (
    <WidePage className="mail-full">
      <Suspense fallback={<Skeleton lines={8} />}>
        <MailPrefsProvider value={preferences}>
          <MailClient key={account.id} mailbox={account.id} initial={{ key: filtersKey(filters), page, error }} labels={labels} tabs={tabs.map(({ id, name }) => ({ id, name }))} categories={categories.map(({ id, name }) => ({ id, name }))} sandbox={account.provider === "sandbox"} />
        </MailPrefsProvider>
      </Suspense>
    </WidePage>
  );
}
