import { getDb, listAdminLog, lookAtCustomer, personDetail, VIEW_MINUTES } from "@app/db";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Ago, At, LogTable, MailboxLink, None } from "@/components/admin/Bits";
import { ReasonGate } from "@/components/admin/ReasonButton";
import { requireOperator } from "@/components/admin/server";
import { CELL, count, words, WRAP } from "@/components/admin/text";
import { Badge, Card, DateTime, DescriptionList, RelativeTime, Section, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Person · Admin" };

export default async function AdminPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requireOperator();
  const db = getDb();
  const id = decodeURIComponent((await params).id);
  const why = await lookAtCustomer(db, operator, "person", id);
  if (why === null) return (<><AdminHeader title="Person" description={<span style={WRAP}>{id}</span>} /><Card><ReasonGate kind="person" id={id} minutes={VIEW_MINUTES} /></Card></>);
  const [person, log] = await Promise.all([personDetail(db, id), listAdminLog(db, { kind: "person", target: id, limit: 20 })]);
  if (!person) notFound();
  return (
    <>
      <AdminHeader title={<span style={WRAP}>{person.email}</span>} description={`You are looking at this because: ${why}`} />
      <Stack gap={6}>
        <Card>
          <DescriptionList items={[
            { term: "Name", detail: person.name ?? "Not given" }, { term: "Id", detail: person.id }, { term: "Joined", detail: <DateTime value={person.created_at} /> },
            { term: "Last seen", detail: person.last_seen ? <RelativeTime value={person.last_seen} /> : "Not signed in" },
            { term: "Signs in with", detail: person.identities.length ? person.identities.map((entry) => words(entry.provider)).join(", ") : "No sign-in service linked" },
          ]} />
        </Card>
        <Section title="Mailboxes">
          <SimpleTable
            caption="Mailboxes" empty={<None>In no mailbox.</None>} columns={[{ header: "Mailbox" }, { header: "Address" }, { header: "Provider" }, { header: "Role" }, { header: "State" }]}
            rows={person.boxes.map((box) => ({ key: box.id, cells: [<MailboxLink key="m" id={box.id} />, <span key="a" style={CELL}>{box.email}</span>, words(box.provider), words(box.role), box.paused ? <Badge key="s" tone="warn">Paused</Badge> : words(box.status)] }))}
          />
        </Section>
        <Section title={`Signed in now: ${count(person.sessions.length)}`}>
          <SimpleTable caption="Sessions" empty={<None>Not signed in anywhere.</None>} columns={[{ header: "With" }, { header: "Since" }, { header: "Last used" }, { header: "Ends" }]} rows={person.sessions.map((session, index) => ({ key: String(index), cells: [words(session.method), <At key="a" value={session.created_at} />, <Ago key="b" value={session.last_used_at} />, <At key="c" value={session.expires_at} />] }))} />
        </Section>
        <Section title="In the admin log"><LogTable caption="In the admin log" entries={log} empty="Nothing." /></Section>
      </Stack>
    </>
  );
}
