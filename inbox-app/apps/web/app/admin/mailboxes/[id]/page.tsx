import { errorLabel, getDb, listAdminLog, lookAtCustomer, mailboxDetail, VIEW_MINUTES } from "@app/db";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Lines } from "@/components/admin/Charts";
import { JobBadge, LogTable, None, PersonLink } from "@/components/admin/Bits";
import { ReasonButton, ReasonGate } from "@/components/admin/ReasonButton";
import { requireOperator } from "@/components/admin/server";
import { count, plural, query, shortDay, words, WRAP } from "@/components/admin/text";
import { Alert, Card, DateTime, DescriptionList, LinkButton, RelativeTime, Section, SimpleTable, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mailbox · Admin" };
const right = "right" as const;
const PAUSE_MESSAGE = "We are looking into a problem with this mailbox. Your email is safe and nothing is lost.";

export default async function AdminMailboxPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requireOperator();
  const db = getDb();
  const id = decodeURIComponent((await params).id);
  const why = await lookAtCustomer(db, operator, "mailbox", id);
  if (why === null) return (<><AdminHeader title="Mailbox" description={<span style={WRAP}>{id}</span>} /><Card><ReasonGate kind="mailbox" id={id} minutes={VIEW_MINUTES} /></Card></>);
  const [box, log] = await Promise.all([mailboxDetail(db, id), listAdminLog(db, { target: id, limit: 20 })]);
  if (!box) notFound();
  const url = `/api/admin/mailboxes/${encodeURIComponent(id)}/pause`;
  return (
    <>
      <AdminHeader
        title={<span style={WRAP}>{box.email}</span>} description={`You are looking at this because: ${why}`}
        actions={box.pause
          ? <ReasonButton variant="primary" url={url} method="DELETE" title="Resume this mailbox?" description={`${plural(box.pause.held, "held job")} will continue in the order they were due.`} confirm="Resume" done="Mailbox resumed" already="It was not paused">Resume</ReasonButton>
          : <ReasonButton variant="danger" url={url} title="Pause this mailbox?" description="The worker starts nothing new for it: no email is read, changed or sent. What is waiting is kept. The customer sees that it is paused." confirm="Pause mailbox" done="Mailbox paused" already="It was already paused" extra={{ name: "message", label: "What the customer reads", hint: "Shown at the top of their screens.", value: PAUSE_MESSAGE, max: 300 }}>Pause mailbox</ReasonButton>}
      />
      <Stack gap={6}>
        {box.pause && (
          <Alert tone="warn" title="Paused">
            By {box.pause.paused_by}, <RelativeTime value={box.pause.paused_at} />. {plural(box.pause.held, "job")} held{box.pause.running > 0 ? `, ${count(box.pause.running)} started before and still finishing` : ""}. The customer reads: {box.pause.message}
          </Alert>
        )}
        <Card>
          <DescriptionList items={[
            { term: "Id", detail: box.id }, { term: "Owner", detail: <PersonLink id={box.owner_id}>{box.owner_id}</PersonLink> },
            { term: "People", detail: box.members.map((row) => `${words(row.name)}: ${count(row.n)}`).join(", ") },
            { term: "Provider", detail: words(box.provider) }, { term: "Connection", detail: words(box.status) }, { term: "Added", detail: <DateTime value={box.created_at} /> },
            { term: "Last email looked at", detail: box.last_email ? <RelativeTime value={box.last_email} /> : "None yet" },
            { term: "Watching for changes", detail: !box.watch?.enabled ? "Off" : box.watch.failing_since ? <>Failing since <DateTime value={box.watch.failing_since} /></> : "On" },
            { term: "Time zone", detail: box.timezone ?? "Not chosen" }, { term: "AI limit per day", detail: box.budget === null ? "None" : `${count(box.budget)} tokens` },
            { term: "Channels", detail: box.channels.length ? box.channels.map((row) => `${words(row.kind)} (${words(row.status)})`).join(", ") : "None" },
          ]} />
        </Card>
        <Card><Lines title="Last 14 days" label="Emails per day, in UTC" labels={box.days.map((day) => shortDay(day.day))} series={[{ name: "Emails looked at", values: box.days.map((day) => day.emails) }, { name: "With AI", values: box.days.map((day) => day.ai) }]} /></Card>
        <Section title="Jobs not done" actions={<LinkButton size="sm" href={`/admin/dead${query({ mailbox: id })}`}>Its failed jobs</LinkButton>}>
          <SimpleTable caption="Jobs not done" empty={<None>None.</None>} columns={[{ header: "State" }, { header: "Jobs", align: right }]} rows={box.jobs.map((row) => ({ key: row.name, cells: [<JobBadge key="s" status={row.name} />, count(row.n)] }))} />
          {box.errors.length > 0 && <p className="ui-muted">Errors: {box.errors.map((row) => `${errorLabel(row.error_class)} ${count(row.n)}`).join(", ")}</p>}
        </Section>
        <Section title="Emails, last 30 days"><SimpleTable caption="Emails by outcome" empty={<None>None.</None>} columns={[{ header: "Outcome" }, { header: "Emails", align: right }]} rows={box.decisions.map((row) => ({ key: row.name, cells: [words(row.name), count(row.n)] }))} /></Section>
        <Section title="Actions, last 30 days"><SimpleTable caption="Actions by kind" empty={<None>None.</None>} columns={[{ header: "Action" }, { header: "Done", align: right }, { header: "Waiting", align: right }, { header: "Failed", align: right }, { header: "Outcome unknown", align: right }]} rows={box.actions.map((row) => ({ key: row.type, cells: [words(row.type), count(row.done), count(row.waiting), count(row.failed), count(row.unknown)] }))} /></Section>
        <Section title="Rules" description="How many of each kind. Names and conditions are not shown."><SimpleTable caption="Rules by kind" empty={<None>No rules.</None>} columns={[{ header: "Kind" }, { header: "May do by itself" }, { header: "On", align: right }, { header: "Off", align: right }]} rows={box.rules.map((row) => ({ key: `${row.kind}:${row.trust_level}`, cells: [words(row.kind), words(row.trust_level), count(row.active), count(row.inactive)] }))} /></Section>
        <Section title="In the admin log"><LogTable caption="In the admin log" entries={log} empty="Nothing." /></Section>
      </Stack>
    </>
  );
}
