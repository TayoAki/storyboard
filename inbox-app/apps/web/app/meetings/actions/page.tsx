import { plainAddress } from "@app/core";
import { LINE_PAGE, listActions, meetingsById, type ActionFilter } from "@app/db";
import Link from "next/link";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount, oneParam, pageOf, whenLabel, type Search } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { ActionLine } from "@/components/meetings/Outcomes";
import { Alert, Card, EmptyState, LinkButton, PageHeader, Pagination, Row, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Action items of all meetings. */
export default async function ActionItemsPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { account, db, zone, today } = base;
  const params = await searchParams;
  const owner = (["all", "us", "others"] as const).find((one) => one === oneParam(params.owner)) ?? "all";
  const show: ActionFilter["show"] = oneParam(params.show) === "done" ? "done" : "open";
  const email = plainAddress(oneParam(params.with)) ?? undefined;
  const page = pageOf(oneParam(params.page));
  const { actions, total } = await listActions(db, account.id, { show, owner, email, page });
  const meetings = await meetingsById(db, account.id, [...new Set(actions.map((action) => action.meetingId))]);
  const address = (change: Record<string, string>) => `/meetings/actions?${new URLSearchParams({ owner, show, ...(email ? { with: email } : {}), ...change })}`;
  const choice = (key: "owner" | "show", value: string, label: string) => { const on = (key === "owner" ? owner : show) === value; return <LinkButton key={value} size="sm" variant={on ? "primary" : "secondary"} aria-current={on ? "true" : undefined} href={address({ [key]: value })}>{label}</LinkButton>; };
  return (
    <>
      <PageHeader title="Action items" eyebrow="Meetings" description="What came out of your meetings, the earliest due first. Nobody is reminded by email: the people named here do not see this list." />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        <Row>{choice("show", "open", "Open")}{choice("show", "done", "Done")}<span aria-hidden="true">·</span>{choice("owner", "all", "Everyone")}{choice("owner", "us", "Me")}{choice("owner", "others", "Others")}</Row>
        {email && <Alert tone="info" actions={<LinkButton size="sm" href="/meetings/actions">Show all</LinkButton>}>Only what <Link href={`/meetings/people/${encodeURIComponent(email)}`}>{email}</Link> does.</Alert>}
        {total === 0 ? <EmptyState icon="check-circle" title={show === "open" ? "No open action items" : "Nothing is done yet"} description="Add action items on the page of a meeting." /> : (
          <Card footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / LINE_PAGE))} hrefFor={(next) => address({ page: String(next) })} summary={`${total} ${total === 1 ? "action item" : "action items"}`} />}>
            <ul className={styles.lines}>{actions.map((action) => {
              const meeting = meetings.get(action.meetingId)!;
              return <li key={action.id}><ActionLine action={action} today={today} people={meeting.people} source={{ ref: meeting.ref, title: meeting.title, when: whenLabel(meeting, zone) }} /></li>;
            })}</ul>
          </Card>
        )}
      </Stack>
    </>
  );
}
