import { getCategoryDetail, getDb, listCategories } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CategoryActions } from "@/components/categories/CategoryActions";
import { MembersTable } from "@/components/categories/MembersTable";
import { percent, plural } from "@/components/categories/text";
import { Badge, BarChart, Card, EmptyState, Grid, PageHeader, Row, Stack, StatCard } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const week = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

export default async function CategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const detail = await getCategoryDetail(db, account.id, (await params).id);
  if (!detail) notFound();
  const { category, members, rules, weeks, recent, recentTotal } = detail;
  const others = (await listCategories(db, account.id)).filter((other) => other.id !== category.id);

  return (
    <>
      <PageHeader eyebrow={<Link href="/categories">Categories</Link>} title={category.name} description={category.description ?? undefined} actions={<CategoryActions category={category} others={others} />} />
      <Stack gap={5}>
        <Grid min={180}>
          <StatCard label="Senders" value={members.length.toLocaleString("en")} />
          <StatCard label="Emails in 30 days" value={recent.toLocaleString("en")} />
          <StatCard label="Share of your mail" value={percent(recent, recentTotal)} hint="Last 30 days" />
        </Grid>
        <Grid min={320}>
          <Card fill>
            <BarChart title="Emails per week" label={`Emails per week from ${category.name}, last 12 weeks`} height={180} data={weeks.map((entry) => ({ label: week.format(entry.start), value: entry.count }))} />
          </Card>
          <Card fill title="Rules that use it">
            {rules.length === 0 ? (
              <EmptyState compact icon="filter" title="No rule uses this category" description="“New rule” above makes one for all of its senders." />
            ) : (
              <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {rules.map((rule) => (
                  <li key={rule.id}>
                    <Row gap={2}><Link href={`/rules/${rule.id}`}>{rule.name}</Link>{!rule.enabled && <Badge>Off</Badge>}</Row>
                    <div className="ui-muted">{[rule.asCondition && "Acts on mail from these senders", rule.asAction && "Puts senders in this category"].filter(Boolean).join(". ")}</div>
                  </li>
                ))}
              </Stack>
            )}
          </Card>
        </Grid>
        <MembersTable members={members} others={others} />
        {members.length >= 2000 && <p className="ui-muted">Showing the {plural(2000, "busiest sender")}.</p>}
      </Stack>
    </>
  );
}
