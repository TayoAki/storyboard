"use client";

import Link from "next/link";
import { Badge, BarChart, Button, DateTime, DescriptionList, Row, Section, SimpleTable, type Tone } from "@/components/ui";
import { STATUS_TEXT, STATUS_TONE } from "@/lib/labels";
import type { DetailData, SenderRow } from "./types";
import { UnsubscribeLink } from "./UnsubscribeLink";
import type { SenderActions } from "./useSenderActions";

/** The pieces shared by the drawer and a sender's own page. */

const weekLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

/** What the user can do about a sender. */
export function SenderButtons({ sender, actions, onUnsubscribe }: { sender: SenderRow; actions: SenderActions; onUnsubscribe: () => void }) {
  const run = async (action: "keep" | "reset" | "block" | "unblock") => void (await actions.act([sender], action));
  return (
    <>
      <Row gap={2}>
        {sender.status !== "kept" ? (
          <Button size="sm" icon="check" loading={actions.busy} onClick={() => run("keep")}>Keep</Button>
        ) : (
          <Button size="sm" loading={actions.busy} onClick={() => run("reset")}>Undo keep</Button>
        )}
        <Button size="sm" onClick={onUnsubscribe}>Unsubscribe</Button>
        {sender.blocked ? (
          <Button size="sm" loading={actions.busy} onClick={() => run("unblock")}>See them again</Button>
        ) : (
          <Button size="sm" icon="archive" loading={actions.busy} onClick={() => run("block")}>Stop seeing them</Button>
        )}
        <Button size="sm" loading={actions.busy} onClick={() => actions.archive([sender])}>Archive their emails</Button>
      </Row>
      <UnsubscribeLink sender={sender} size="sm" onOpened={() => void actions.act([sender], "unsubscribe")} />
    </>
  );
}

export function SenderFacts({ sender }: { sender: SenderRow }) {
  return (
    <DescriptionList
      items={[
        { term: "Emails", detail: `${sender.total} in all, ${sender.recent} in the last 30 days` },
        { term: "First email", detail: <DateTime value={sender.firstSeenAt} dateOnly /> },
        { term: "Latest email", detail: <DateTime value={sender.lastSeenAt} /> },
        { term: "What happened", detail: `${sender.matched} matched a rule · ${sender.archived} archived · ${sender.neededApproval} needed your approval` },
      ]}
    />
  );
}

/** Volume, the rules that matched, and their latest emails. */
export function SenderActivity({ sender, detail }: { sender: SenderRow; detail: Pick<DetailData, "emails" | "rules" | "weeks"> }) {
  return (
    <>
      <BarChart
        title="Emails per week"
        label={`Emails per week from ${sender.email}, last 12 weeks`}
        height={160}
        data={detail.weeks.map((week) => ({ label: weekLabel.format(new Date(week.start)), value: week.count }))}
      />
      <Section title="Rules that matched">
        {detail.rules.length === 0 ? (
          <p className="ui-muted" style={{ margin: 0 }}>No rule has matched their emails.</p>
        ) : (
          <Row gap={2}>
            {detail.rules.map((rule) => (
              <Badge key={rule.name}>
                {rule.name} × {rule.count}
              </Badge>
            ))}
          </Row>
        )}
      </Section>
      <Section title="Recent emails" description="Subjects only. This app does not keep the text of your emails.">
        <SimpleTable
          dense
          caption={`Recent emails from ${sender.email}`}
          columns={[{ header: "Subject" }, { header: "Outcome" }, { header: "Received" }]}
          rows={detail.emails.map((email) => ({
            key: email.messageId,
            cells: [
              <Link key="s" href={`/activity/${email.decisionId}`} style={{ overflowWrap: "anywhere" }}>{email.subject || "(no subject)"}</Link>,
              <span key="o">
                <Badge tone={(STATUS_TONE[email.status] || "neutral") as Tone}>{STATUS_TEXT[email.status] ?? email.status}</Badge>
                {email.ruleName && <div className="ui-muted">{email.ruleName}</div>}
              </span>,
              <DateTime key="d" value={email.at} dateOnly />,
            ],
          }))}
          empty="No emails recorded."
        />
      </Section>
    </>
  );
}
