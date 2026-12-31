"use client";

import { useEffect, useState } from "react";
import {
  apiRequest, Badge, BarChart, Button, DateTime, DescriptionList, Drawer, ErrorState, Row, Section, SimpleTable, Skeleton, Stack, type Tone,
} from "@/components/ui";
import { STATUS_TEXT, STATUS_TONE } from "@/lib/labels";
import { SenderBadges } from "./SenderBadges";
import { displayName, type DetailData, type SenderRow } from "./types";
import { UnsubscribeLink } from "./UnsubscribeLink";
import type { SenderActions } from "./useSenderActions";

const weekLabel = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

/** Everything about one sender: what to do, how much they send, which rules matched, and their latest emails. */
export function SenderDrawer({ sender, onClose, actions, onUnsubscribe }: { sender: SenderRow | null; onClose: () => void; actions: SenderActions; onUnsubscribe: (sender: SenderRow) => void }) {
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const id = sender?.id;

  useEffect(() => {
    if (!id) return;
    let current = true;
    setDetail(null);
    setError(null);
    apiRequest<DetailData>(`/api/senders/${id}`, { method: "GET" }).then((result) => {
      if (!current) return;
      if (result.ok) setDetail(result.data);
      else setError(result.error);
    });
    return () => {
      current = false;
    };
  }, [id, attempt]);

  if (!sender) return null;
  // The list row is the freshest copy of the sender's state after an action.
  const run = async (action: "keep" | "reset" | "block" | "unblock") => void (await actions.act([sender], action));

  return (
    <Drawer open onClose={onClose} title={displayName(sender)} description={sender.name ? sender.email : `From ${sender.domain}`}>
      <Stack gap={5}>
        <Stack gap={3}>
          <SenderBadges sender={sender} />
          {sender.suggestion && <div className="ui-muted">{sender.suggestion.reasons.join(" · ")}</div>}
          <Row gap={2}>
            {sender.status !== "kept" ? (
              <Button size="sm" icon="check" loading={actions.busy} onClick={() => run("keep")}>Keep</Button>
            ) : (
              <Button size="sm" loading={actions.busy} onClick={() => run("reset")}>Undo keep</Button>
            )}
            <Button size="sm" onClick={() => onUnsubscribe(sender)}>Unsubscribe</Button>
            {sender.blocked ? (
              <Button size="sm" loading={actions.busy} onClick={() => run("unblock")}>See them again</Button>
            ) : (
              <Button size="sm" icon="archive" loading={actions.busy} onClick={() => run("block")}>Stop seeing them</Button>
            )}
            <Button size="sm" loading={actions.busy} onClick={() => actions.archive([sender])}>Archive their emails</Button>
          </Row>
          <UnsubscribeLink sender={sender} size="sm" onOpened={() => void actions.act([sender], "unsubscribe")} />
        </Stack>

        <DescriptionList
          items={[
            { term: "Emails", detail: `${sender.total} in all, ${sender.recent} in the last 30 days` },
            { term: "First email", detail: <DateTime value={sender.firstSeenAt} dateOnly /> },
            { term: "Latest email", detail: <DateTime value={sender.lastSeenAt} /> },
            { term: "What happened", detail: `${sender.matched} matched a rule · ${sender.archived} archived · ${sender.neededApproval} needed your approval` },
          ]}
        />

        {error && <ErrorState compact message={error} action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} />}
        {!detail && !error && <Skeleton lines={6} />}
        {detail && (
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
                    <span key="s" style={{ overflowWrap: "anywhere" }}>{email.subject || "(no subject)"}</span>,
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
        )}
      </Stack>
    </Drawer>
  );
}
