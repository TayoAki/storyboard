import { meetingHref } from "@app/core";
import { getNote, meetingsById } from "@app/db";
import { notFound } from "next/navigation";
import { loadAccount, readId, whenLabel } from "@/components/meetings/load";
import styles from "@/components/meetings/meetings.module.css";
import { BringNoteBack, EditNote, UseVersion } from "@/components/meetings/Notes";
import { Alert, Card, DateTime, LinkButton, PageHeader, Row, Section, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";

/** One note with every version it ever had. */
export default async function NotePage({ params }: { params: Promise<{ id: string }> }) {
  const base = await loadAccount();
  if (!base) return null;
  const found = await getNote(base.db, base.account.id, readId((await params).id));
  if (!found) notFound();
  const { note, versions } = found;
  const meeting = (await meetingsById(base.db, base.account.id, [note.meetingId])).get(note.meetingId)!;
  const older = versions.filter((one) => one.version !== note.version);
  return (
    <>
      <PageHeader eyebrow="Note" title={meeting.title} description={whenLabel(meeting, base.zone)} actions={<LinkButton icon="arrow-left" href={meetingHref(meeting.ref)}>Back to the meeting</LinkButton>} />
      <Stack gap={5}>
        {note.deletedAt ? <Alert tone="warn" title="This note was taken away" actions={<BringNoteBack id={note.id} />}>Bring it back to change it.</Alert> : <Card><EditNote key={note.version} note={note} /></Card>}
        {note.deletedAt && <Card><div className={styles.text}>{note.body}</div></Card>}
        <Section title="Earlier versions" description={older.length ? "Using an old text again saves it as the newest version, so nothing is lost." : "None. Every time the note is saved, the text before it is kept here."}>
          <Stack gap={4}>
            {older.map((one) => (
              <Card key={one.version}>
                <Stack gap={3}>
                  <Row><strong>Version {one.version}</strong><span className="ui-muted">{one.savedBy && `${one.savedBy}, `}<DateTime value={one.savedAt} /></span>{!note.deletedAt && <UseVersion id={note.id} body={one.body} version={note.version} />}</Row>
                  <div className={styles.text}>{one.body}</div>
                </Stack>
              </Card>
            ))}
          </Stack>
        </Section>
      </Stack>
    </>
  );
}
