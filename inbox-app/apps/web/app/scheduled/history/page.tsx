import { decodeCursor, getDb, HISTORY_OUTCOMES, listScheduledHistory, type HistoryOutcome } from "@app/db";
import Link from "next/link";
import { ScheduledItem } from "@/components/scheduled/ScheduledItem";
import { ScheduledTabs } from "@/components/scheduled/ScheduledTabs";
import { EmptyState, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const OUTCOMES: { value: HistoryOutcome | ""; label: string }[] = [{ value: "", label: "Everything" }, { value: "ran", label: "Ran" }, { value: "cancelled", label: "Cancelled" }, { value: "failed", label: "Failed" }];

export default async function ScheduledHistoryPage({ searchParams }: { searchParams: Promise<{ outcome?: string; before?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const query = await searchParams;
  const outcome = Object.keys(HISTORY_OUTCOMES).find((name) => name === query.outcome) as HistoryOutcome | undefined;
  const cursor = typeof query.before === "string" && decodeCursor(query.before) ? query.before : null;
  const { items, nextCursor } = await listScheduledHistory(getDb(), account.id, { outcome, cursor });
  const link = (next: { outcome?: string; before?: string }) => `/scheduled/history?${new URLSearchParams(Object.entries(next).filter((entry): entry is [string, string] => !!entry[1]))}`;

  return (
    <>
      <PageHeader title="Scheduled" description="Delayed actions that ran or were cancelled, latest first, and why." />
      <ScheduledTabs current="history" />
      <Stack gap={4}>
        <Row as="nav" gap={2} aria-label="Outcome">
          {OUTCOMES.map((option) => (
            <LinkButton key={option.value} size="sm" href={link({ outcome: option.value })} variant={(outcome ?? "") === option.value ? "primary" : "secondary"} aria-current={(outcome ?? "") === option.value ? "page" : undefined}>
              {option.label}
            </LinkButton>
          ))}
        </Row>
        {items.length === 0 ? (
          <EmptyState icon="clock" title={cursor ? "Nothing older" : "Nothing here yet"} description="Once a delayed action runs or is cancelled, it is listed here with the reason." action={cursor ? <Link href={link({ outcome })}>Back to the latest</Link> : undefined} />
        ) : (
          <ul className="sch-list">
            {items.map((item) => (
              <ScheduledItem key={item.id} action={item} />
            ))}
          </ul>
        )}
        <Row justify="between">
          {cursor && items.length > 0 ? <LinkButton size="sm" href={link({ outcome })}>Latest</LinkButton> : <span />}
          {nextCursor && <LinkButton size="sm" iconEnd="arrow-right" href={link({ outcome, before: nextCursor })}>Older</LinkButton>}
        </Row>
      </Stack>
    </>
  );
}
