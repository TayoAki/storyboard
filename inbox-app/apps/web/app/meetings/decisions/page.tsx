import { LINE_PAGE, listDecisions, meetingsById } from "@app/db";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount, oneParam, pageOf, whenLabel, type Search } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { DecisionLine } from "@/components/meetings/Outcomes";
import { Button, Card, EmptyState, Field, Input, PageHeader, Pagination, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Decisions of all meetings, newest meeting first. */
export default async function DecisionsPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { account, db, zone } = base;
  const params = await searchParams;
  const [query, page] = [oneParam(params.q) ?? "", pageOf(oneParam(params.page))];
  const { decisions, total } = await listDecisions(db, account.id, { query, page });
  const meetings = await meetingsById(db, account.id, [...new Set(decisions.map((one) => one.meetingId))]);
  return (
    <>
      <PageHeader title="Decisions" eyebrow="Meetings" description="What was decided, and where. A decision that no longer stands is struck through, not hidden." />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        <form action="/meetings/decisions"><Stack gap={3}><Field label="Words in the decision or the meeting's title"><Input type="search" name="q" defaultValue={query} maxLength={200} /></Field><div><Button type="submit" icon="search">Search</Button></div></Stack></form>
        {total === 0 ? <EmptyState icon="check-circle" title={query ? "No decisions found" : "No decisions yet"} description={query ? "Try fewer words." : "Write them down on the page of a meeting."} /> : (
          <Card footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / LINE_PAGE))} hrefFor={(next) => `/meetings/decisions?${new URLSearchParams({ q: query, page: String(next) })}`} summary={`${total} ${total === 1 ? "decision" : "decisions"}`} />}>
            <ul className={styles.lines}>{decisions.map((decision) => { const meeting = meetings.get(decision.meetingId)!; return <li key={decision.id}><DecisionLine decision={decision} source={{ ref: meeting.ref, title: meeting.title, when: whenLabel(meeting, zone) }} /></li>; })}</ul>
          </Card>
        )}
      </Stack>
    </>
  );
}
