import { describeWait, describeWeekdays } from "@app/core";
import { getDb, listEnrollments, listSequences, stepResults, type EnrollmentStatus } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { SequenceBadge } from "@/components/leads/bits";
import { EnrollmentTable } from "@/components/leads/EnrollmentTable";
import { SequenceActions } from "@/components/leads/SequenceActions";
import { sequenceFormData } from "@/components/leads/sequence-data";
import { one, type Params } from "@/components/people/filter";
import { plural } from "@/components/people/format";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { RightsNotice } from "@/components/people/RightsNotice";
import { Alert, Badge, Card, Grid, LinkButton, PageHeader, Pagination, Row, Stack, StatCard, Timeline, TimelineItem } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 50;
const SHOW: [EnrollmentStatus | undefined, string][] = [[undefined, "Everybody"], ["held", "Needs an answer"], ["drafted", "Draft for you"], ["active", "Waiting"], ["finished", "Finished"], ["stopped", "Left"]];

/** One sequence: what it says, how it does, and who is in it. */
export default async function SequencePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const id = (await params).id;
  const sequence = (await listSequences(db, account.id)).find((entry) => entry.id === id);
  if (!sequence) notFound();
  const query = await searchParams;
  const status = SHOW.find(([value]) => value === one(query.show))?.[0];
  const page = pageOf(query);
  const [results, { people, total }, { quiet }, tz] = await Promise.all([stepResults(db, account.id, id), listEnrollments(db, account.id, { sequenceId: id, status }, { page, pageSize: PAGE }), sequenceFormData(account.id), timezoneOf(account)]);
  const { counts } = sequence;
  const sends = sequence.autoSend && sequence.steps.some((step) => step.mode === "send");
  const href = (show?: string, next = 1) => `/leads/sequences/${id}?${new URLSearchParams({ ...(show ? { show } : {}), ...(next > 1 ? { page: String(next) } : {}) })}`;
  return (
    <>
      {sequence.status === "active" && counts.active > 0 && <AutoRefresh seconds={10} />}
      <PageHeader eyebrow={<Link href="/leads/sequences">Sequences</Link>} title={sequence.name} description={<><SequenceBadge status={sequence.status} />{" "}{sends ? <Badge tone="accent" icon="zap">May send by itself</Badge> : <Badge>Drafts only</Badge>}</>} actions={<SequenceActions sequence={sequence} />} />
      <Stack gap={5}>
        <RightsNotice need="send">You can pause this sequence and take people out of it, but not change it, switch it on or add anybody.</RightsNotice>
        {sequence.status === "paused" && sequence.pausedReason && <Alert tone="warn" title="The app paused this sequence">{sequence.pausedReason}</Alert>}
        <Grid min={150}>
          <StatCard label="In it now" value={counts.active + counts.drafted + counts.held} hint={`${counts.started} ever`} /><StatCard label="Wait for you" value={counts.drafted + counts.held} /><StatCard label="Emails sent" value={counts.sent} hint={counts.failed ? `${counts.failed} went wrong` : undefined} /><StatCard label="Replied" value={counts.replied} hint={counts.started ? `of ${plural(counts.started, "person", "people")}` : undefined} />
        </Grid>
        <Grid min={320}>
          <Card fill title="Steps" actions={<LinkButton size="sm" href={`/leads/sequences/${id}/edit`}>Edit</LinkButton>}>
            <Timeline>
              {sequence.steps.map((step) => {
                const result = results[step.id];
                return (
                  <TimelineItem key={step.id} icon={step.mode === "send" ? "send" : "edit"} title={<span style={{ overflowWrap: "anywhere" }}>{step.subject || "Answer in the same conversation"}</span>} time={step.waitHours === 0 ? "At once" : `After ${describeWait(step.waitHours)}`}>
                    <div style={{ overflowWrap: "anywhere" }}>{step.body.length > 160 ? `${step.body.slice(0, 160)}…` : step.body}</div>
                    <div className="ui-muted">{step.mode === "send" ? (sequence.autoSend ? "Sends, for trusted leads" : "Would send, but the sequence may not") : "Makes a draft"}{result ? ` · ${result.sent} sent, ${result.replies} replied to it` : ""}</div>
                  </TimelineItem>
                );
              })}
            </Timeline>
          </Card>
          <Card fill title="Rules it keeps">
            <ul style={{ margin: 0, paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
              <li>Ends at the first answer, returned email or “stop”, and when you write to them yourself.</li>
              <li>Never writes to anybody on your <Link href="/people/do-not-contact">do-not-contact list</Link>.</li>
              {sends && <li>Sends at most {sequence.dailyCap} emails in 24 hours, {describeWeekdays(sequence.sendDays).replace(/^Every/, "every")}, from {sequence.sendFrom} to {sequence.sendUntil}{quiet ? `, and not in your quiet hours (${quiet})` : ""}.</li>}
              {sends && <li>Sends only to leads from a trusted form tool. Everybody else gets a draft for you to check.</li>}
              <li>{sequence.enrollRuleName ? <>New leads of the rule <Link href={`/rules/${sequence.enrollRuleId}`}>{sequence.enrollRuleName}</Link> start by themselves.</> : "Nobody starts by themselves. You add people."}</li>
            </ul>
          </Card>
        </Grid>
        <Row gap={2} role="group" aria-label="Show">{SHOW.map(([value, label]) => <LinkButton key={label} size="sm" href={href(value)} variant={value === status ? "primary" : "secondary"} aria-current={value === status ? "true" : undefined}>{label}</LinkButton>)}</Row>
        <EnrollmentTable people={people} title={plural(total, "person", "people")} tz={tz} sequenceId={id} />
        {total > PAGE && <Pagination page={page} pageCount={Math.ceil(total / PAGE)} hrefFor={(next) => href(status, next)} />}
      </Stack>
    </>
  );
}
