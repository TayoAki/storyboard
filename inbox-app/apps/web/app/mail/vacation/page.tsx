import { getAccountSettings, getDb, listAbsences, type Absence } from "@app/db";
import Link from "next/link";
import { SetupNav } from "@/components/mail/MailNav";
import { StopAbsence } from "@/components/mail/StopAbsence";
import { dayIn } from "@/components/mail/when";
import { IfMay } from "@/components/mail/Rights";
import { Alert, Badge, Card, EmptyState, LinkButton, PageHeader, Row, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vacation reply · Inbox app" };

export default async function VacationPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [absences, { timezone }] = await Promise.all([listAbsences(db, account.id), getAccountSettings(db, account.id)]);
  // The end is the first moment that no longer counts: show the day before it.
  const days = (absence: Absence) => `${dayIn(absence.startsAt, timezone)} to ${absence.stoppedAt ? dayIn(absence.stoppedAt, timezone) : absence.endsAt ? dayIn(new Date(absence.endsAt.getTime() - 1), timezone) : "when you turn it off"}`;
  const href = (absence: Absence) => `/mail/vacation/${encodeURIComponent(absence.id)}`;
  const on = absences.find((absence) => absence.state === "on");
  const add = <IfMay need="send"><LinkButton href="/mail/vacation/new" icon="plus" variant={absences.length > 0 ? "secondary" : "primary"}>{absences.length > 0 ? "Plan another" : "Set up a vacation reply"}</LinkButton></IfMay>;
  return (
    <>
      <PageHeader eyebrow="Mail" title="Vacation reply" description="Tells people who write that you are away: each person once, and never lists or robots." actions={absences.length > 0 ? add : undefined} />
      <SetupNav />
      {absences.length === 0 ? <EmptyState icon="calendar" title="You are not away" description="Write what people should know, choose the days, and it turns itself on and off." action={add} /> : (
        <Stack gap={5}>
          {on && <Card title={on.name} actions={<Row gap={2}><Badge tone="good">On now</Badge><IfMay need="send"><StopAbsence id={on.id} planned={false} /></IfMay></Row>} footer={<Link href={href(on)}>Change it, or see who got it</Link>}><Stack gap={3}><p style={{ margin: 0 }}>{days(on)} · {on.replies} {on.replies === 1 ? "reply" : "replies"} sent or on the way · {on.skipped} emails left without one</p><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{on.body}</div></Stack></Card>}
          {!on && <Alert tone="info">No vacation reply is on right now.</Alert>}
          <Card flush title="All absences">
            <SimpleTable
              caption="Absences" columns={[{ header: "Absence" }, { header: "Days" }, { header: "State" }, { header: "Replies", align: "right" }]}
              rows={absences.map((absence) => ({ key: absence.id, cells: [<Link key="n" href={href(absence)}>{absence.name}</Link>, days(absence), absence.state === "on" ? <Badge key="s" tone="good">On now</Badge> : absence.state === "planned" ? <Badge key="s" tone="info">Planned</Badge> : "Over", absence.replies] }))}
            />
          </Card>
        </Stack>
      )}
    </>
  );
}
