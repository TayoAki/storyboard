import { categoryHistory, getDb } from "@app/db";
import Link from "next/link";
import { describeChange, plural } from "@/components/categories/text";
import { ButtonGroup, Card, DateTime, EmptyState, LinkButton, PageHeader, Pagination, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const SIZE = 50;
const VIEWS = [["", "Everything"], ["user", "By you"], ["rule", "By rules"], ["ai", "By AI"], ["list", "The list itself"]] as const;

export default async function CategoryHistoryPage({ searchParams }: { searchParams: Promise<{ page?: string; show?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const show = VIEWS.some(([key]) => key === query.show) ? (query.show ?? "") : "";
  const page = Math.max(1, Math.min(100_000, Math.trunc(Number(query.page)) || 1));
  const filter = show === "list" ? { about: "list" as const } : show ? { source: show as "user" | "rule" | "ai", about: "senders" as const } : {};
  const { entries, total } = await categoryHistory(getDb(), account.id, { page, pageSize: SIZE, ...filter });
  const href = (to: { show?: string; page?: number }) => `/categories/history?${new URLSearchParams({ ...(to.show ? { show: to.show } : {}), ...(to.page && to.page > 1 ? { page: String(to.page) } : {}) })}`;

  return (
    <>
      <PageHeader eyebrow={<Link href="/categories">Categories</Link>} title="Category history" description="Who put which sender where, and changes to your list of categories." />
      <Stack gap={4}>
        <div style={{ overflowX: "auto" }}>
          <ButtonGroup label="Show">
            {VIEWS.map(([key, label]) => <LinkButton key={key} size="sm" href={href({ show: key })} aria-current={key === show ? "true" : undefined} variant={key === show ? "primary" : "secondary"}>{label}</LinkButton>)}
          </ButtonGroup>
        </div>
        <Card flush footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / SIZE))} hrefFor={(to) => href({ show, page: to })} summary={plural(total, "change")} />}>
          <SimpleTable
            caption="Category changes, newest first"
            columns={[{ header: "Change" }, { header: "Made by" }, { header: "When" }]}
            rows={entries.map((entry) => ({
              key: entry.id,
              cells: [
                <div key="c" style={{ minWidth: 200, overflowWrap: "anywhere" }}>{entry.senderId ? <Link href={`/senders/${entry.senderId}`}>{describeChange(entry)}</Link> : describeChange(entry)}</div>,
                entry.source === "user" ? "You" : entry.source === "rule" ? `Rule “${entry.ruleName ?? "deleted"}”` : entry.runId ? <Link key="m" href={`/categories/run/${entry.runId}`}>AI</Link> : "AI",
                <div key="w" style={{ minWidth: 110 }}><DateTime value={entry.at} /></div>,
              ],
            }))}
            empty={<EmptyState compact icon="clock" title="Nothing here yet" description="Changes appear as soon as a sender gets a category." />}
          />
        </Card>
      </Stack>
    </>
  );
}
