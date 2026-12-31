import { localDay } from "@app/core";
import { absenceLog, getAbsence, getAccountSettings, getDb } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AbsenceForm } from "@/components/mail/AbsenceForm";
import { decodeId } from "@/components/mail/server";
import { StopAbsence } from "@/components/mail/StopAbsence";
import { messageHref } from "@/components/mail/types";
import { whenIn } from "@/components/mail/when";
import { FormFor, IfMay } from "@/components/mail/Rights";
import { Alert, Badge, Card, EmptyState, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "An absence · Inbox app" };
const STATUS: Record<string, { label: string; tone: "good" | "bad" | "warn" | "neutral" | "info" }> = {
  applied: { label: "Sent", tone: "good" }, pending: { label: "On its way", tone: "info" }, executing: { label: "On its way", tone: "info" }, failed: { label: "Not sent", tone: "bad" }, cancelled: { label: "Cancelled", tone: "neutral" }, unknown: { label: "Not certain", tone: "warn" },
};

/** One absence: its settings, who got the reply, and who did not and why. */
export default async function AbsencePage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const absence = await getAbsence(db, account.id, decodeId((await params).id));
  if (!absence) notFound();
  const [log, { timezone }] = await Promise.all([absenceLog(db, account.id, absence.id), getAccountSettings(db, account.id)]);
  return (
    <>
      <PageHeader eyebrow="Vacation reply" title={absence.name} description={absence.state === "on" ? "On now." : absence.state === "planned" ? `Turns on ${whenIn(absence.startsAt, timezone)}.` : `Over since ${whenIn(absence.stoppedAt ?? absence.endsAt!, timezone)}.`} actions={absence.state !== "ended" ? <IfMay need="send"><StopAbsence id={absence.id} planned={absence.state === "planned"} /></IfMay> : undefined} />
      <Stack gap={5}>
        {absence.state === "ended"
          ? <Card title="What it said"><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{absence.body}</div></Card>
          : <FormFor need="send"><AbsenceForm id={absence.id} timezone={timezone} running={absence.state === "on"} start={{ name: absence.name, firstDay: localDay(absence.startsAt, timezone), lastDay: absence.endsAt ? localDay(new Date(absence.endsAt.getTime() - 1), timezone) : "", body: absence.body, audience: absence.audience, dailyCap: String(absence.dailyCap) }} /></FormFor>}
        <Card flush title={`${absence.replies} got the reply`}>
          {log.replies.length === 0 ? <EmptyState compact icon="mail" title="Nobody yet" /> : (
            <SimpleTable
              caption="Who got the reply" columns={[{ header: "Person" }, { header: "Their email" }, { header: "Reply" }, { header: "When" }]}
              rows={log.replies.map((reply) => {
                const status = STATUS[reply.status] ?? { label: reply.status, tone: "neutral" as const };
                return { key: reply.email, cells: [<span key="p" style={{ overflowWrap: "anywhere" }}>{reply.email}</span>, <Link key="m" href={messageHref(reply.messageId)}>{reply.subject || "(no subject)"}</Link>, <span key="s">{reply.decisionId ? <Link href={`/activity/${encodeURIComponent(reply.decisionId)}`}><Badge tone={status.tone}>{status.label}</Badge></Link> : <Badge tone={status.tone}>{status.label}</Badge>}{reply.error && <div className="ui-muted">{reply.error}</div>}</span>, whenIn(reply.createdAt, timezone)] };
              })}
            />
          )}
        </Card>
        <Card flush title={`${absence.skipped} emails got none`} description={log.reasons.length > 0 ? log.reasons.map((entry) => `${entry.reason}: ${entry.count}`).join(" · ") : undefined}>
          {log.skips.length === 0 ? <EmptyState compact icon="shield" title="None left out" description="Emails from lists, robots and unproven senders show up here with the reason." /> : (
            <SimpleTable
              caption="Emails without a reply" columns={[{ header: "From" }, { header: "Email" }, { header: "Why not" }, { header: "When" }]}
              rows={log.skips.map((skip) => ({ key: skip.messageId, cells: [<span key="p" style={{ overflowWrap: "anywhere" }}>{skip.email}</span>, <Link key="m" href={messageHref(skip.messageId)}>{skip.subject || "(no subject)"}</Link>, skip.reason, whenIn(skip.createdAt, timezone)] }))}
            />
          )}
        </Card>
        {absence.state === "ended" && <Alert tone="info">This absence is over and cannot be changed.</Alert>}
      </Stack>
    </>
  );
}
