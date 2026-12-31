import { defaultCalendarId, getDb, listCalendarImports, listCalendars } from "@app/db";
import { ConfirmButton } from "@/components/calendar/controls";
import { ImportForm } from "@/components/calendar/ImportForm";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { Badge, Card, Collapsible, DateTime, Grow, PageHeader, Row, Section, SectionNav, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await defaultCalendarId(db, account.id);
  const [calendars, imports] = await Promise.all([listCalendars(db, account.id), listCalendarImports(db, account.id)]);
  return (
    <>
      <PageHeader title="Import a calendar" eyebrow="Calendar" description="Bring in events from another program. To take yours out, open a calendar and export it." />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={6}>
        <ImportForm calendars={calendars.filter((calendar) => !calendar.readOnly).map(({ id, name }) => ({ id, name }))} />
        {imports.length > 0 && (
          <Section title="Earlier imports">
            <Stack gap={3}>
              {imports.map((one) => (
                <Card key={one.id}>
                  <Row align="start">
                    <Grow style={{ flexBasis: 260 }}>
                      <strong>{one.fileName}</strong>
                      <div className="ui-muted">{one.added} added to {one.calendarName ?? "a calendar since deleted"}{one.alreadyThere > 0 && `, ${one.alreadyThere} already there`} · <DateTime value={one.createdAt} /></div>
                    </Grow>
                    {one.undoneAt ? <Badge>Taken back</Badge> : one.left > 0 && <ConfirmButton url={`/api/calendar/import/${one.id}`} icon="undo" label="Take it back" title={`Remove the ${one.left} events from “${one.fileName}”?`} message="Events from this file that you changed since go too." done="The import was taken back" />}
                  </Row>
                  {one.skipped.length + one.warnings.length > 0 && (
                    <Collapsible title={`${one.skipped.length} left out${one.warnings.length ? `, ${one.warnings.length} to check` : ""}`}>
                      <ul style={{ margin: 0, paddingLeft: "1.2em", overflowWrap: "anywhere" }}>{one.warnings.map((text, i) => <li key={`w${i}`}>{text}</li>)}{one.skipped.map((entry, i) => <li key={i}>{entry.title}: {entry.reason}</li>)}</ul>
                    </Collapsible>
                  )}
                </Card>
              ))}
            </Stack>
          </Section>
        )}
      </Stack>
    </>
  );
}
