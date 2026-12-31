import { meetingHref } from "@app/core";
import { meetingsById, NOTE_PAGE, searchNotes } from "@app/db";
import Link from "next/link";
import { MEETING_LINKS } from "@/components/meetings/links";
import { loadAccount, oneParam, pageOf, whenLabel, type Search } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { BringNoteBack } from "@/components/meetings/Notes";
import { Button, Card, EmptyState, Field, Input, LinkButton, PageHeader, Pagination, Row, SectionNav, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** The part of a note around the first match, with the match marked. */
function Excerpt({ body, query }: { body: string; query: string }) {
  const at = query ? body.toLowerCase().indexOf(query.toLowerCase()) : -1;
  const from = Math.max(0, at - 90);
  const text = body.slice(from, from + 320);
  if (at < 0) return <>{text}{body.length > 320 && "…"}</>;
  return <>{from > 0 && "…"}{body.slice(from, at)}<mark>{body.slice(at, at + query.length)}</mark>{body.slice(at + query.length, from + 320)}{from + 320 < body.length && "…"}</>;
}

/** Search over notes, and the ones that were taken away. */
export default async function NotesPage({ searchParams }: { searchParams: Search }) {
  const base = await loadAccount();
  if (!base) return null;
  const { account, db, zone } = base;
  const params = await searchParams;
  const [query, deleted, page] = [oneParam(params.q) ?? "", oneParam(params.show) === "away", pageOf(oneParam(params.page))];
  const { notes, total } = await searchNotes(db, account.id, { query, deleted, page });
  const meetings = await meetingsById(db, account.id, [...new Set(notes.map((note) => note.meetingId))]);
  const address = (next: number) => `/meetings/notes?${new URLSearchParams({ q: query, ...(deleted ? { show: "away" } : {}), page: String(next) })}`;
  return (
    <>
      <PageHeader title={deleted ? "Notes taken away" : "Notes"} eyebrow="Meetings" description={deleted ? "They stay here until you bring them back." : "Every note you wrote for a meeting, the newest meeting first."} actions={deleted ? <LinkButton href="/meetings/notes" icon="arrow-left">All notes</LinkButton> : <LinkButton href="/meetings/notes?show=away" icon="trash">Notes taken away</LinkButton>} />
      <SectionNav label="Meetings" links={MEETING_LINKS} />
      <Stack gap={5}>
        <form action="/meetings/notes"><Stack gap={3}>
          {deleted && <input type="hidden" name="show" value="away" />}
          <Field label="Words" hint="Looks in the notes, and in the titles and people of their meetings."><Input type="search" name="q" defaultValue={query} maxLength={200} /></Field>
          <div><Button type="submit" variant="primary" icon="search">Search</Button></div>
        </Stack></form>
        {total === 0 ? <EmptyState icon="edit" title={query ? "No notes found" : deleted ? "Nothing was taken away" : "No notes yet"} description={query ? "Try fewer words." : deleted ? undefined : "Open a meeting and write the first one."} /> : (
          <Card footer={<Pagination page={page} pageCount={Math.max(1, Math.ceil(total / NOTE_PAGE))} hrefFor={address} summary={`${total} ${total === 1 ? "note" : "notes"}`} />}>
            <ul className={styles.lines}>{notes.map((note) => {
              const meeting = meetings.get(note.meetingId)!;
              return (
                <li key={note.id}>
                  <Link href={meetingHref(meeting.ref)}><strong>{meeting.title}</strong></Link> <span className="ui-muted">{whenLabel(meeting, zone)}</span>
                  <div className={styles.text}><Excerpt body={note.body} query={query} /></div>
                  <Row><Link href={`/meetings/notes/${note.id}`}>Open the note</Link>{deleted && <BringNoteBack id={note.id} />}</Row>
                </li>
              );
            })}</ul>
          </Card>
        )}
      </Stack>
    </>
  );
}
