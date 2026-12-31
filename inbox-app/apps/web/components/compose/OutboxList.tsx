"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IfMay } from "@/components/mail/Rights";
import {
  Badge, Button, Card, Collapsible, DateTime, EmptyState, Grow, LinkButton, RelativeTime, Row, Section, Stack,
  useConfirm, useToast, type Tone,
} from "@/components/ui";
import type { IconName } from "@/components/ui/Icon";
import { requestJson } from "./http";
import { ScheduleDialog } from "./ScheduleDialog";
import { SENT_FOLDER_URL, type OutboxRow } from "./types";
import { UndoSetting } from "./UndoSetting";

const draftUrl = (row: OutboxRow) => `/mail/compose?draft=${encodeURIComponent(row.draftId)}&returnTo=${encodeURIComponent("/mail/compose/outbox")}`;
const people = (row: OutboxRow) => (row.to.length === 0 ? "Recipients not recorded" : row.to.length <= 3 ? row.to.join(", ") : `${row.to.slice(0, 3).join(", ")} and ${row.to.length - 3} more`);
const subjectOf = (row: OutboxRow) => row.subject || "(no subject)";

/** The status in words, never by colour alone. */
function describe(row: OutboxRow): { label: string; tone: Tone; icon: IconName } {
  if (row.status === "queued") return { label: row.mode === "later" ? "Scheduled" : "About to send", tone: "info", icon: "clock" };
  if (row.status === "sending") return { label: "Sending", tone: "info", icon: "send" };
  if (row.status === "sent") return { label: "Sent", tone: "good", icon: "check" };
  if (row.status === "cancelled") return { label: "Cancelled", tone: "neutral", icon: "x-circle" };
  if (row.status === "failed") return { label: "Not sent", tone: "bad", icon: "alert" };
  if (row.resolution === "sent") return { label: "Sent (you confirmed)", tone: "good", icon: "check" };
  if (row.resolution === "not_sent_keep") return { label: "Not sent (you confirmed)", tone: "neutral", icon: "x-circle" };
  if (row.resolution === "not_sent_resend") return { label: "Not sent, sent again", tone: "neutral", icon: "refresh" };
  return { label: "May have been sent", tone: "warn", icon: "help" };
}

export function OutboxList({ rows, undoSeconds, sandbox }: { rows: OutboxRow[]; undoSeconds: number; sandbox: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [moving, setMoving] = useState<OutboxRow | null>(null);

  const toAnswer = rows.filter((row) => row.status === "unknown" && row.resolution === null);
  const waiting = rows.filter((row) => row.status === "queued" || row.status === "sending");
  const history = rows.filter((row) => !toAnswer.includes(row) && !waiting.includes(row));

  async function act(row: OutboxRow, path: string, body: unknown, done: (data: any) => void) {
    setBusy(row.id);
    const reply = await requestJson(`/api/mail/compose/sends/${encodeURIComponent(row.id)}/${path}`, { method: "POST", body });
    setBusy(null);
    if (reply.ok) done(reply.data);
    else toast.error("That did not work", reply.error ?? undefined);
    router.refresh();
  }

  const cancel = (row: OutboxRow) => act(row, "cancel", undefined, () => toast({ title: "Send cancelled", description: "The draft is still in Drafts.", action: { label: "Open draft", onClick: () => router.push(draftUrl(row)) } }));

  async function answer(row: OutboxRow, outcome: "sent" | "not_sent_keep" | "not_sent_resend") {
    if (outcome === "not_sent_resend") {
      const ok = await confirm({
        title: "Send it now?",
        message: `Only do this if “${subjectOf(row)}” is not in your Sent folder. It goes to ${people(row)} at once, and this cannot be undone or repeated.`,
        confirmLabel: "It was not sent. Send it", cancelLabel: "Go back", danger: true,
      });
      if (!ok) return;
    }
    await act(row, "resolve", { outcome }, () => toast.success(outcome === "sent" ? "Marked as sent" : outcome === "not_sent_keep" ? "Marked as not sent. The draft is kept" : "Sending it now"));
  }

  if (rows.length === 0) {
    return (
      <Stack gap={5}>
        <EmptyState icon="send" title="Nothing sent yet" description="Emails you write and send here show up in this list, with the ones still waiting at the top." action={<LinkButton href="/mail/compose" variant="primary" icon="edit">Write an email</LinkButton>} />
        <Options undoSeconds={undoSeconds} sandbox={sandbox} />
      </Stack>
    );
  }

  return (
    <Stack gap={6}>
      {toAnswer.length > 0 && (
        <Section title="Needs your answer" description="Sending these was interrupted part-way. The app does not know whether they went out, and it will not try again by itself, because that could send the same email twice.">
          <Stack gap={3}>
            {toAnswer.map((row) => (
              <Card key={row.id} tone="warn" title={subjectOf(row)} description={`To ${people(row)}`}>
                <Stack gap={3}>
                  <div>
                    <Badge tone="warn" icon="help">May have been sent</Badge>{" "}
                    <span className="ui-muted">Interrupted <RelativeTime value={row.finishedAt ?? row.createdAt} />.</span>
                  </div>
                  <p style={{ margin: 0 }}>
                    Look in your Sent folder for this email, then say what you found.
                    {row.draftStillThere === true && " A hint: it is still in your Drafts, which usually means it did not go out."}
                    {row.draftStillThere === false && " A hint: it is no longer in your Drafts, which usually means it did go out."}
                  </p>
                  <Row gap={2}>
                    <LinkButton href={SENT_FOLDER_URL} icon="external">Check the Sent folder</LinkButton>
                    <IfMay need="send"><Button icon="check" loading={busy === row.id} onClick={() => answer(row, "sent")}>It was sent</Button>
                    <Button loading={busy === row.id} onClick={() => answer(row, "not_sent_keep")}>It was not sent. Keep the draft</Button>
                    <Button variant="danger" icon="send" loading={busy === row.id} onClick={() => answer(row, "not_sent_resend")}>It was not sent. Send it</Button></IfMay>
                  </Row>
                </Stack>
              </Card>
            ))}
          </Stack>
        </Section>
      )}

      {waiting.length > 0 && (
        <Section title="Waiting to send">
          <Stack gap={3}>
            {waiting.map((row) => (
              <Card key={row.id}>
                <Row gap={3} align="start">
                  <Grow style={{ flexBasis: 260 }}>
                    <strong>{subjectOf(row)}</strong>
                    <div className="ui-muted">To {people(row)}</div>
                    <div style={{ marginTop: "var(--s-2)" }}>
                      <Badge tone="info" icon={describe(row).icon}>{describe(row).label}</Badge>{" "}
                      {row.status === "queued" && row.sendAfter ? <span className="ui-muted">Goes at <DateTime value={row.sendAfter} /></span> : <span className="ui-muted">{row.status === "sending" ? "Being handed to the mailbox now" : "Goes as soon as possible"}</span>}
                    </div>
                  </Grow>
                  {row.status === "queued" && (
                    <Row gap={2}>
                      <IfMay need="send"><Button size="sm" icon="clock" onClick={() => setMoving(row)} disabled={busy === row.id}>Change time</Button></IfMay>
                      <IfMay need="act"><Button size="sm" icon="x-circle" loading={busy === row.id} onClick={() => cancel(row)}>Cancel send</Button></IfMay>
                    </Row>
                  )}
                </Row>
              </Card>
            ))}
          </Stack>
        </Section>
      )}

      {history.length > 0 && (
        <Card flush title="Earlier" description={history.length >= 100 ? "The latest 100." : undefined}>
          <ul aria-label="Emails sent or stopped earlier" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {history.map((row, index) => {
              const state = describe(row);
              return (
                <li key={row.id} style={{ padding: "var(--s-3) var(--s-4)", borderTop: index === 0 ? undefined : "1px solid var(--line)" }}>
                  <Row gap={3} align="start">
                    <Grow style={{ flexBasis: 240 }}>
                      <strong style={{ overflowWrap: "anywhere" }}>{subjectOf(row)}</strong>
                      <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>To {people(row)}</div>
                      {row.status === "failed" && row.error && <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>Why: {row.error}</div>}
                    </Grow>
                    <Row gap={3}>
                      <Badge tone={state.tone} icon={state.icon}>{state.label}</Badge>
                      <span className="ui-muted"><DateTime value={row.finishedAt ?? row.createdAt} /></span>
                      {row.canOpenDraft && <IfMay need="act"><LinkButton size="sm" href={draftUrl(row)} icon="edit">Open draft</LinkButton></IfMay>}
                    </Row>
                  </Row>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Options undoSeconds={undoSeconds} sandbox={sandbox} />

      <ScheduleDialog
        open={moving !== null}
        title="Change the send time"
        confirmLabel="Move"
        busy={busy !== null}
        onClose={() => setMoving(null)}
        onChoose={(when) => {
          const row = moving!;
          setMoving(null);
          void act(row, "reschedule", { sendAt: when.toISOString() }, () => toast.success("Send time changed"));
        }}
      />
    </Stack>
  );
}

function Options({ undoSeconds, sandbox }: { undoSeconds: number; sandbox: boolean }) {
  return (
    <Collapsible title="How sending works here" meta={undoSeconds > 0 ? `${undoSeconds} seconds to undo` : "No undo time"}>
      <Stack gap={4}>
        <UndoSetting value={undoSeconds} />
        <ul className="ui-muted" style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
          <li>Each email is handed to the mailbox once. If that is interrupted, it is listed under “Needs your answer” and is never retried without you.</li>
          <li>A scheduled email can wait up to 24 hours, and can be cancelled or moved until it starts sending.</li>
          <li>A sent email cannot be called back.</li>
          {sandbox && <li>This account is the sandbox mailbox: “sent” means stored in this app’s Sent folder. Nothing is delivered to anyone.</li>}
        </ul>
      </Stack>
    </Collapsible>
  );
}
