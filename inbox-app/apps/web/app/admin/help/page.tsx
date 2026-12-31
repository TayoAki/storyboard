import { getDb, helpVoteSummary } from "@app/db";
import Link from "next/link";
import { Text } from "@/components/admin/Bits";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { PeriodLinks } from "@/components/admin/PeriodLinks";
import { daysOf, requireOperator, type Search } from "@/components/admin/server";
import { count } from "@/components/admin/text";
import { EmptyState, SimpleTable } from "@/components/ui";
import { ARTICLES } from "@/content/help";

export const dynamic = "force-dynamic";
export const metadata = { title: "Help votes · Admin" };
const right = "right" as const;

export default async function AdminHelpPage({ searchParams }: { searchParams: Search }) {
  await requireOperator();
  const days = daysOf((await searchParams).days);
  const rows = await helpVoteSummary(getDb(), days);
  const titles = new Map(ARTICLES.map((article) => [article.slug, article.title]));
  return (
    <>
      <AdminHeader title="Help votes" description="What readers said about each help article, the least helpful first. Votes are counted without names." actions={<PeriodLinks path="/admin/help" days={days} />} />
      {rows.length === 0 ? <EmptyState icon="help" title={`No votes in the last ${days} days`} /> : (
        <SimpleTable
          caption="Votes per article" columns={[{ header: "Article" }, { header: "Helped", align: right }, { header: "Did not help", align: right }, { header: "Question not answered", align: right }, { header: "Not clear", align: right }, { header: "Wrong", align: right }]}
          rows={rows.map((row) => ({ key: row.article, cells: [titles.has(row.article) ? <Text key="a"><Link href={`/help/${row.article}`}>{titles.get(row.article)}</Link></Text> : "An article that no longer exists", count(row.yes), count(row.no), count(row.unanswered), count(row.unclear), count(row.wrong)] }))}
        />
      )}
    </>
  );
}
