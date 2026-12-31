import { getDb, listCalendarConnections } from "@app/db";
import { offeredServices } from "@/app/api/calendar/connect/oauth";
import { AutoRefresh } from "@/components/Buttons";
import { ConfirmButton, ConnectSandbox, SyncButton } from "@/components/calendar/controls";
import { CALENDAR_LINKS } from "@/components/calendar/links";
import { oneParam } from "@/components/calendar/load";
import { Alert, Badge, Card, EmptyState, Grow, PageHeader, RelativeTime, Row, SectionNav, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const PROBLEMS: Record<string, string> = {
  unavailable: "That calendar service is not set up here.", expired: "That attempt had expired, or did not start in this browser. Please try again.",
  cancelled: "The connection was cancelled. Nothing was changed.", refused: "The connection could not be saved. You may already have the most you can connect.",
};
const NAMES = { google: "Google Calendar", microsoft: "Microsoft calendar" };

export default async function ConnectionsPage({ searchParams }: Props) {
  const account = await currentAccount();
  if (!account) return null;
  const connections = await listCalendarConnections(getDb(), account.id);
  const problem = PROBLEMS[oneParam((await searchParams).problem) ?? ""];
  const services = offeredServices();
  const canTest = account.provider === "sandbox" && !connections.some((one) => one.provider === "sandbox");
  return (
    <>
      {connections.some((one) => one.status === "connecting") && <AutoRefresh />}
      <PageHeader title="Outside calendars" eyebrow="Calendar" description="See another calendar here, and keep its busy times off your booking page. This app only reads it: nothing you do here changes the other calendar." />
      <SectionNav label="Calendar" links={CALENDAR_LINKS} />
      <Stack gap={5}>
        {problem && <Alert tone="warn">{problem}</Alert>}
        {connections.map((one) => (
          <Card key={one.id} tone={one.status === "error" ? "bad" : undefined}>
            <Stack gap={3}>
              <Row align="start">
                <Grow style={{ flexBasis: 260 }}>
                  <Row><strong>{one.label}</strong><Badge tone={one.status === "active" ? "good" : one.status === "error" ? "bad" : "info"}>{{ active: "Connected", error: "Not working", connecting: "Connecting" }[one.status]}</Badge></Row>
                  <div className="ui-muted">{one.calendars} {one.calendars === 1 ? "calendar" : "calendars"}, {one.events} events · {one.lastSyncedAt ? <>read <RelativeTime value={one.lastSyncedAt} /></> : "not read yet"}</div>
                </Grow>
                <Row><SyncButton id={one.id} /><ConfirmButton url={`/api/calendar/connections/${one.id}`} label="Remove" title={`Remove ${one.label}?`} message="Its events disappear from this app and no longer count as busy. The other calendar is not changed. To withdraw the permission as well, do that in your account at the service." done="Connection removed" /></Row>
              </Row>
              {one.lastError && <Alert tone="bad">{one.lastError}</Alert>}
            </Stack>
          </Card>
        ))}
        {connections.length > 0 && <Alert tone="info">Outside calendars are read every 15 minutes. Something added there in the last few minutes may not count as busy yet.</Alert>}
        {services.map((service) => <Card key={service} title={NAMES[service]} description="You will be asked to allow reading your calendars, and nothing more."><a className="ui-btn" href={`/api/calendar/connect/start?service=${service}`}>Connect {NAMES[service]}</a></Card>)}
        {canTest && <Card title="Test calendar service" description="For sandbox mailboxes: a small calendar outside this app, to see how a connection behaves."><ConnectSandbox /></Card>}
        {connections.length === 0 && services.length === 0 && !canTest && <EmptyState icon="link" title="No calendar service is set up here" description="You can still bring events in from a file." />}
      </Stack>
    </>
  );
}
