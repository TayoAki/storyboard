"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, DescriptionList, LinkButton, ProgressBar, Row, Spinner, Stack } from "@/components/ui";
import { requestJson } from "./http";
import { OUTBOX_URL, type Content, type SendJson } from "./types";

export type PendingSend = { sendId: string; /** When the undo time ends, on this device's clock. */ deadline: number; undoSeconds: number };

type Props = {
  pending: PendingSend;
  content: Content;
  sandbox: boolean;
  /** The send was stopped: go back to editing. */
  onUndone: () => void;
  /** The send reached an end: sent, failed, unknown, or cancelled somewhere else. */
  onSettled: (send: SendJson) => void;
};

/**
 * What shows between pressing Send and the email leaving: a countdown with
 * "Undo send". The email is already queued on the server, so closing the page
 * does not stop it; only Undo (here or in the outbox) does.
 */
export function SendPanel({ pending, content, sandbox, onUndone, onSettled }: Props) {
  const [now, setNow] = useState(() => Date.now());
  const [status, setStatus] = useState<SendJson["status"]>("queued");
  const [undoing, setUndoing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const settled = useRef(false);
  const callbacks = useRef({ onUndone, onSettled });
  callbacks.current = { onUndone, onSettled };
  const undoButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    undoButton.current?.focus();
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const reply = await requestJson<{ send: SendJson }>(`/api/mail/compose/sends/${encodeURIComponent(pending.sendId)}`);
      if (!alive || settled.current || !reply.ok || !reply.data) return;
      const send = reply.data.send;
      setStatus(send.status);
      if (send.status !== "queued" && send.status !== "sending") {
        settled.current = true;
        callbacks.current.onSettled(send);
      }
    };
    const timer = setInterval(poll, 700);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [pending.sendId]);

  async function undo() {
    setUndoing(true);
    setProblem(null);
    const reply = await requestJson<{ send?: SendJson }>(`/api/mail/compose/sends/${encodeURIComponent(pending.sendId)}/cancel`, { method: "POST" });
    setUndoing(false);
    if (reply.ok) {
      settled.current = true;
      callbacks.current.onUndone();
    } else setProblem(reply.error ?? "The send could not be stopped.");
  }

  const left = Math.max(0, Math.ceil((pending.deadline - now) / 1000));
  const waiting = status === "queued";
  const overdue = waiting && now - pending.deadline > 15_000;
  return (
    <Card title={waiting && left > 0 ? `Sending in ${left} ${left === 1 ? "second" : "seconds"}` : "Sending…"}>
      <Stack gap={4}>
        <div role="status" aria-live="polite" className="ui-sr-only">{waiting && left > 0 ? (left % 5 === 0 ? `Sending in ${left} seconds. Undo is available.` : "") : "Sending"}</div>
        {waiting && left > 0 && pending.undoSeconds > 0 ? <ProgressBar label="Time left to undo" value={pending.undoSeconds - left} max={pending.undoSeconds} /> : <Row gap={2}><Spinner size="sm" /> <span className="ui-muted">{waiting ? "Handing it to the mailbox…" : "The mailbox is sending it…"}</span></Row>}
        <DescriptionList items={[{ term: "To", detail: content.to.join(", ") }, ...(content.cc.length ? [{ term: "Cc", detail: content.cc.join(", ") }] : []), { term: "Subject", detail: content.subject || "(no subject)" }]} />
        {problem && <Alert tone="bad" title="Could not undo">{problem}</Alert>}
        {overdue && (
          <Alert tone="warn" title="Still waiting">
            The part of the app that sends mail has not picked this up yet. You can leave this page: the email goes out when it does, and until then you can stop it here or in the outbox.
          </Alert>
        )}
        <Row gap={2}>
          <Button ref={undoButton} variant="primary" icon="undo" onClick={undo} loading={undoing} disabled={!waiting}>Undo send</Button>
          <LinkButton href={OUTBOX_URL} variant="ghost">Outbox</LinkButton>
        </Row>
        <p className="ui-muted" style={{ margin: 0 }}>
          {waiting ? "Undo brings the draft back to edit. Leaving this page does not stop the send." : "Too late to undo: it is on its way."}
          {sandbox && " This is the sandbox mailbox, so nothing leaves this computer."}
        </p>
      </Stack>
    </Card>
  );
}
