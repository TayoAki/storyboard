"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, CodeBlock, CopyButton, DescriptionList, Field, LinkButton, Row, Select, Spinner, Stack, useApi, type Tone } from "@/components/ui";
import { describeAction, matchedBy, STATUS_TEXT } from "@/lib/labels";

export type SampleOption = { id: string; label: string; from: string; fromName?: string; subject: string; body: string; needsAi: boolean };

type Status = {
  state: "waiting" | "no_worker" | "processing" | "retrying" | "failed" | "done" | "unknown";
  waitedSeconds: number;
  error: string | null;
  decision: null | {
    status: string; ruleName: string | null; source: string | null; reason: string; confidence: number | null;
    actions: { type: string; params: Record<string, string>; status: string; policyReason: string }[];
  };
};

const ACTION_TONE: Record<string, Tone> = { applied: "good", awaiting_approval: "warn", failed: "bad", unknown: "bad" };
const WORKER_COMMAND = "pnpm dev:worker";

/** Polls what happened to one delivered email until there is a final answer. Keeps polling while no worker runs, so starting one is noticed. */
function useSampleStatus(messageId: string | null): Status | null {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    setStatus(null);
    if (!messageId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let next: Status | null = null;
      try {
        const response = await fetch(`/api/onboarding/sample?messageId=${encodeURIComponent(messageId)}`, { cache: "no-store" });
        if (response.ok) next = (await response.json()) as Status;
      } catch {
        // A dropped request is retried on the next tick.
      }
      if (stopped) return;
      if (next) setStatus(next);
      const final = next && ["done", "failed", "unknown"].includes(next.state);
      if (!final) timer = setTimeout(poll, next?.state === "no_worker" || next?.state === "retrying" ? 3000 : 1200);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [messageId]);
  return status;
}

function Result({ decision }: { decision: NonNullable<Status["decision"]> }) {
  const matched = decision.ruleName !== null;
  const waiting = decision.actions.some((action) => action.status === "awaiting_approval");
  return (
    <Card
      tone={decision.status === "failed" ? "bad" : matched ? "good" : "warn"}
      title={matched ? `The rule “${decision.ruleName}” handled it` : "No rule matched this email"}
      actions={<Badge tone={decision.status === "applied" ? "good" : decision.status === "failed" ? "bad" : "warn"}>{STATUS_TEXT[decision.status] ?? decision.status}</Badge>}
    >
      <Stack gap={3}>
        {matched ? (
          <DescriptionList
            items={[
              { term: "Why", detail: decision.reason },
              {
                term: "Decided by",
                detail: decision.source === "model" ? `The AI${decision.confidence !== null ? `, ${Math.round(decision.confidence * 100)}% sure` : ""}` : `${matchedBy({ source: decision.source }).replace(/^./, (letter) => letter.toUpperCase())}, without the AI`,
              },
              {
                term: "What it did",
                detail: (
                  <Stack gap={2}>
                    {decision.actions.map((action, index) => (
                      <Row key={index} gap={2}>
                        <span>{describeAction(action.type, action.params)}</span>
                        <Badge tone={ACTION_TONE[action.status] ?? "neutral"}>{STATUS_TEXT[action.status] ?? action.status}</Badge>
                      </Row>
                    ))}
                  </Stack>
                ),
              },
            ]}
          />
        ) : (
          <p style={{ margin: 0 }}>
            {decision.reason}. The email was left alone, which is what happens to any email no rule covers. Go back a step to add a rule that fits, or send a different
            example.
          </p>
        )}
        <Row>
          {waiting && (
            <LinkButton href="/review" variant="primary" size="sm" icon="check-circle">
              Approve it in the review queue
            </LinkButton>
          )}
          <LinkButton href="/activity" size="sm" icon="activity">
            See it in Activity
          </LinkButton>
          <LinkButton href="/sandbox" size="sm" icon="flask">
            Look at the mailbox
          </LinkButton>
        </Row>
      </Stack>
    </Card>
  );
}

export function SampleStep(props: { options: SampleOption[]; sandbox: boolean; hasRules: boolean; messageId: string | null; onSent: (messageId: string | null) => void }) {
  const api = useApi();
  const [choice, setChoice] = useState(props.options[0]?.id ?? "");
  const status = useSampleStatus(props.messageId);
  const option = props.options.find((entry) => entry.id === choice) ?? props.options[0];
  const result = useRef<HTMLDivElement>(null);

  // A remembered email that no longer exists (for example after deleting all data): forget it.
  const { messageId, onSent } = props;
  useEffect(() => {
    if (messageId && status?.state === "unknown") onSent(null);
  }, [messageId, status?.state, onSent]);

  if (!props.sandbox) {
    return (
      <Alert tone="info" title="Test emails are only for the practice mailbox">
        This account is connected to a real mailbox, so the app will not put a made-up email in it. Send yourself an email that one of your rules should catch, then watch
        Activity.
      </Alert>
    );
  }
  if (!option) return null;

  async function send() {
    if (!option) return;
    const sent = await api.run<{ messageId: string }>("/api/ingest/sandbox", {
      body: { from: option.from, fromName: option.fromName, subject: option.subject, body: option.body, authPass: true },
      refresh: false,
    });
    if (sent.ok) {
      props.onSent(sent.data.messageId);
      result.current?.focus();
    }
  }

  const watching = Boolean(props.messageId) && status?.state !== "unknown";
  const inFlight = watching && (!status || ["waiting", "processing"].includes(status.state));

  return (
    <Stack gap={4}>
      {!props.hasRules && (
        <Alert tone="warn" title="You have no rules yet">
          You can still send the test email, but nothing will match it. Go back one step to add a rule first.
        </Alert>
      )}
      <Field label="Test email" hint="Examples for the rules you have. It is delivered to your practice mailbox, exactly as a real email would arrive.">
        <Select value={option.id} onChange={(event) => setChoice(event.target.value)} options={props.options.map((entry) => ({ value: entry.id, label: entry.label }))} />
      </Field>
      <Card>
        <Stack gap={2}>
          <div className="ui-muted">From {option.fromName ? `${option.fromName} <${option.from}>` : option.from}</div>
          <strong>{option.subject}</strong>
          <CodeBlock>{option.body}</CodeBlock>
        </Stack>
      </Card>
      {option.needsAi && <p className="ui-muted" style={{ margin: 0 }}>This example is decided by the AI, so the mail worker needs a model key (LLM_API_KEY) to handle it.</p>}
      <Row>
        <Button variant={watching ? "secondary" : "primary"} icon="send" loading={api.busy} disabled={inFlight} onClick={send}>
          {watching ? "Send another test email" : "Send test email"}
        </Button>
      </Row>
      {api.error && (
        <Alert tone="bad" title="The test email was not delivered">
          {api.error}
        </Alert>
      )}

      <div ref={result} tabIndex={-1} aria-live="polite" style={{ outline: "none" }}>
        {watching && (!status || status.state === "waiting" || status.state === "processing") && (
          <Row gap={3}>
            <Spinner size="sm" />
            <span>
              {status?.state === "processing" ? "The mail worker is handling it…" : "Delivered. Waiting for the mail worker to pick it up…"}
            </span>
          </Row>
        )}
        {watching && status?.state === "no_worker" && (
          <Alert tone="warn" title="The mail worker is not running">
            <Stack gap={3}>
              <span>
                Your test email was delivered {status.waitedSeconds} seconds ago and is still waiting. The web app only receives email; a separate program, the mail worker,
                applies your rules. Start it in a terminal, in the app’s folder:
              </span>
              <CodeBlock actions={<CopyButton text={WORKER_COMMAND} />}>{WORKER_COMMAND}</CodeBlock>
              <Row gap={3}>
                <Spinner size="sm" />
                <span>This page keeps checking. The result appears here a moment after the worker starts; there is no need to send the email again.</span>
              </Row>
            </Stack>
          </Alert>
        )}
        {watching && status?.state === "retrying" && (
          <Alert tone="warn" title="The first attempt failed; the worker will try again">
            <Stack gap={2}>
              <span>{status.error ?? "No reason was recorded."}</span>
              <span className="ui-muted">Retries are spaced out (5 seconds, then 20, then longer). This page keeps checking.</span>
            </Stack>
          </Alert>
        )}
        {watching && status?.state === "failed" && (
          <Alert tone="bad" title="The worker could not handle this email">
            {status.error ?? "No reason was recorded."} It is listed under Activity, where it can be retried.
          </Alert>
        )}
        {watching && status?.state === "done" && status.decision && <Result decision={status.decision} />}
      </div>
    </Stack>
  );
}
