import { describeSearch, may, readSearch, searchParams as asParams } from "@app/core";
import { getDb, listMailSearches, searchMail, touchMailSearch } from "@app/db";
import { FindNav } from "@/components/mail/MailNav";
import { SearchScreen } from "@/components/mail/SearchScreen";
import { labelNames, oneEach, tryPage } from "@/components/mail/server";
import { PageHeader } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Search mail · Inbox app" };

/** Search with conditions. The search is the address: /mail/search?from=dana&files=1. */
export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const member = await currentMember();
  if (!member) return null;
  const { account } = member;
  const params = oneEach(await searchParams);
  const { fields, problems } = readSearch(params);
  const db = getDb();
  const blank = Object.keys(fields).every((field) => field === "view");
  const [labels, saved, { page, failed }] = await Promise.all([
    labelNames(account), listMailSearches(db, account.id),
    blank || problems.length > 0 ? { page: null, failed: false } : tryPage(() => searchMail(db, account, fields, { limit: 50 })),
    params.saved && may(member.actor, "act") ? touchMailSearch(db, account.id, params.saved.slice(0, 100)) : null,
  ]);
  return (
    <>
      <PageHeader eyebrow="Mail" title="Search mail" description="By words, people, days, labels, size and files." />
      <FindNav />
      <SearchScreen
        key={asParams(fields).toString()} fields={fields} page={page} failed={failed} labels={labels}
        errors={problems.length > 0 ? Object.fromEntries(problems.map((problem) => [problem.field, problem.message])) : null}
        saved={saved.slice(0, 12).map((entry) => ({ id: entry.id, name: entry.name, href: `/mail/search?${asParams(entry.search)}&saved=${entry.id}`, what: describeSearch(entry.search) }))}
      />
    </>
  );
}
