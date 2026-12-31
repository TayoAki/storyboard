import { plainAddress } from "@app/core";
import { listActions, meetingsById, meetingsWith } from "@app/db";
import { notFound } from "next/navigation";
import { MeetingList } from "@/components/meetings/MeetingList";
import { isOver, loadAccount, oneParam, pageOf, readId, whenLabel, type Search } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { ActionLine } from "@/components/meetings/Outcomes";
import { Card, EmptyState, LinkButton, PageHeader, Pagination, Section, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
const PAGE = 20;

/** Every meeting with one person. */
export default async function MeetingPersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { account, db, zone, today } = base;
  const email = plainAddress(readId((await params).id));
  if (!email) notFound();
  const meetings = await meetingsWith(db, account.id, email);
  const { actions, total } = await listActions(db, account.id, { show: "open", owner: "all", email });
  if (meetings.length === 0 && total === 0) notFound();
  const sources = await meetingsById(db, account.id, [...new Set(actions.map((action) => action.meetingId))]);
  const name = meetings.flatMap((meeting) => meeting.people).filter((person) => person.email === email && person.name).at(-1)?.name;
  const past = meetings.filter(isOver).reverse();
  const coming = meetings.filter((meeting) => !isOver(meeting) && meeting.state !== "gone");
  const page = pageOf(oneParam((await searchParams).page));
  return (
    <>
      <PageHeader eyebrow="People you meet" title={name || email} description={name ? email : undefined} actions={<>
        <LinkButton icon="mail" href={`/mail?view=all&q=${encodeURIComponent(email)}`}>Emails</LinkButton>
        <LinkButton icon="plus" href={`/meetings/new?with=${encodeURIComponent(email)}`}>Add a meeting</LinkButton>
      </>} />
      <Stack gap={6}>
        {actions.length > 0 && <Card title="What they said they would do" actions={total > actions.length ? <LinkButton size="sm" href={`/meetings/actions?with=${encodeURIComponent(email)}`}>All {total}</LinkButton> : undefined}><ul className={styles.lines}>{actions.map((action) => { const meeting = sources.get(action.meetingId)!; return <li key={action.id}><ActionLine action={action} today={today} people={meeting.people} source={{ ref: meeting.ref, title: meeting.title, when: whenLabel(meeting, zone) }} /></li>; })}</ul></Card>}
        <Section title="Coming up">{coming.length ? <MeetingList meetings={coming.slice(0, 10)} zone={zone} today={today} /> : <EmptyState compact icon="calendar" title="Nothing planned" />}</Section>
        <Section title="Past meetings">{past.length ? <MeetingList meetings={past.slice((page - 1) * PAGE, page * PAGE)} zone={zone} today={today} footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(past.length / PAGE))} hrefFor={(next) => `/meetings/people/${encodeURIComponent(email)}?page=${next}`} summary={`${past.length} ${past.length === 1 ? "meeting" : "meetings"}`} />} /> : <EmptyState compact icon="calendar" title="You have not met yet" />}</Section>
      </Stack>
    </>
  );
}
