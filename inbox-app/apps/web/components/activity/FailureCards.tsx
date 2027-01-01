"use client";

import type { FailedAction, FailedJob } from "@app/db";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Badge, Button, Card, DateTime, Grow, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import { describeAction } from "@/lib/labels";
import { plural } from "./shared";

const tries = (attempts: number | null, max?: number) =>
  attempts == null ? "Number of tries not recorded" : max ? `Tried ${attempts} of ${max} times` : `Tried ${plural(attempts, "time")}`;

function Frame(props: { title: ReactNode; badge: ReactNode; about: ReactNode; error: string | null; meta: ReactNode; children: ReactNode; advice: ReactNode }) {
  return (
    <Card tone="bad">
      <Stack gap={3}>
        <Row align="start" gap={3}>
          <Grow style={{ flexBasis: 260 }}>
            <strong>{props.title}</strong>
            <div className="ui-muted">{props.about}</div>
          </Grow>
          {props.badge}
        </Row>
        <div>
          <div className="ui-muted">What went wrong</div>
          <div style={{ overflowWrap: "anywhere" }}>{props.error ?? "No error message was recorded."}</div>
          <div className="ui-muted">{props.meta}</div>
        </div>
        <div>{props.advice}</div>
        <Row gap={2}>{props.children}</Row>
      </Stack>
    </Card>
  );
}

const emailLink = (decisionId: string | null, subject: string | null, from: string | null) =>
  decisionId ? (
    <>
      For <Link href={`/activity/${decisionId}`}>“{subject || "(no subject)"}”</Link> from {from}
    </>
  ) : null;

/** A background job that used up all its tries. Putting it back in the queue is always safe. */
export function FailedJobCard({ job }: { job: FailedJob }) {
  const api = useApi();
  const toast = useToast();
  const action = job.action_type ? describeAction(job.action_type, job.action_params ?? {}) : null;
  const attempted =
    job.type === "process-message" ? "Reading an incoming email and deciding what to do with it"
    : job.type === "mail-arrived" ? "Looking up an email that just arrived in Outlook"
    : job.type === "execute-action" ? `Running an action you approved${action ? `: ${action}` : ""}`
    : job.type === "run-scheduled-action" ? `Running a scheduled action${action ? `: ${action}` : ""}`
    : job.type === "undo-action" ? `Undoing an action${action ? `: ${action}` : ""}`
    : `A background task (${job.type})`;
  const advice =
    job.type === "undo-action" ? "Trying again is safe: an undo only puts the email back the way it was, and does nothing if that is already done."
    : job.type === "process-message" ? "Trying again is safe: an email is only ever handled once, and a second try picks up where the first stopped."
    : "Trying again is safe: it only runs steps that have not finished, and never repeats an email that may have been sent.";

  const retry = async () => {
    const result = await api.run(`/api/failures/jobs/${job.id}/retry`);
    if (result.ok) toast.success("Trying again", "It is back in the queue.");
    else toast.error("Could not retry", result.error);
  };

  return (
    <Frame
      title={attempted}
      badge={<Badge tone="bad" icon="x-circle">Gave up</Badge>}
      about={emailLink(job.decision_id, job.subject, job.from_email) ?? (job.message_id ? "The email could not be read, so its subject is not known." : "Not tied to one email.")}
      error={job.error}
      meta={
        <>
          {tries(job.attempts, job.max_attempts)}
          {job.at && (
            <>
              {" "}· last try <DateTime value={job.at} />
            </>
          )}
        </>
      }
      advice={advice}
    >
      <Button size="sm" variant="primary" icon="refresh" loading={api.busy} onClick={retry}>
        Try again
      </Button>
    </Frame>
  );
}

/** An action that failed, or an email that may or may not have gone out. */
export function FailedActionCard({ action }: { action: FailedAction }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [working, setWorking] = useState<string | null>(null);
  const what = describeAction(action.type, action.params ?? {});
  const outbound = action.tier >= 2;
  const unconfirmed = action.status === "unknown";
  const tool = action.type === "call_tool";
  const recipient = action.type === "reply" ? action.from_email : (action.params.to ?? "the recipient");

  const call = async (key: string, url: string, body: unknown, done: [string, string]) => {
    setWorking(key);
    const result = await api.run(url, { body });
    setWorking(null);
    if (result.ok) toast.success(...done);
    else toast.error("That did not work", result.error);
  };

  const wasSent = () => call("sent", `/api/failures/actions/${action.id}/resolve`, { checked: true, resolution: "was_sent" }, [tool ? "Recorded as done" : "Recorded as sent", "Nothing was sent again."]);
  const sendNow = async () => {
    const ok = await confirm({
      title: tool ? "Call the tool again now?" : `Send this email to ${recipient} now?`,
      message: tool ? "Only continue if you looked in the other service and nothing happened there. If the first call did arrive, this does it twice." : "Only continue if you looked in your Sent folder and the email is not there. If it was already sent, this person will get it twice.",
      confirmLabel: tool ? "It did not run: call it" : "It was not sent: send it",
      danger: true,
    });
    if (ok) await call("send", `/api/failures/actions/${action.id}/resolve`, { checked: true, resolution: "not_sent_send_now" }, ["Sending now", "It is in the queue and will go out once."]);
  };
  const retry = () => call("retry", `/api/failures/actions/${action.id}/retry`, undefined, ["Trying again", "It is back in the queue."]);

  return (
    <Frame
      title={tool ? `${unconfirmed ? "May have run" : "Did not finish"}: ${what}` : unconfirmed ? `May have been sent: ${what}` : outbound ? `Could not send: ${what}` : `Could not finish: ${what}`}
      badge={unconfirmed ? <Badge tone="bad" icon="alert">Unconfirmed</Badge> : <Badge tone="bad" icon="x-circle">Failed</Badge>}
      about={
        <>
          {emailLink(action.decision_id, action.subject, action.from_email)}
          {action.rule_name && ` · asked for by the rule “${action.rule_name}”`}
          {action.matched_rules.length > 1 && ` (${action.matched_rules.length} rules matched: ${action.matched_rules.join(", ")})`}
          {action.run_at && <> · was scheduled for <DateTime value={action.run_at} /></>}
        </>
      }
      error={action.error}
      meta={
        <>
          {tries(action.attempts)} · <DateTime value={action.at} />
        </>
      }
      advice={
        tool ? (
          <>
            Calls to other services are never repeated on their own, because that could do something twice. The answer, if there was one, is under <Link href="/tools/calls">Connected tools, Calls</Link>. Look in the other service to see whether anything happened, then tell the app what you found.
          </>
        ) : unconfirmed ? (
          <>
            The app was sending this email when it was interrupted, so it cannot tell whether it went out. It has <strong>not</strong> been tried again, because that could send it twice. Look in your Sent folder for an email to <strong>{recipient}</strong>, then tell the app what you found.
          </>
        ) : outbound ? (
          <>
            The mail service reported an error, so this email was most likely not sent. Emails are never retried on their own. Look in your Sent folder for an email to <strong>{recipient}</strong> to be sure, then tell the app what you found.
          </>
        ) : (
          "Trying again is safe: this action can be repeated without harm, and you can undo it afterwards."
        )
      }
    >
      {outbound ? (
        <>
          <Button size="sm" icon="check" loading={working === "sent"} disabled={api.busy} onClick={wasSent}>
            {tool ? "I checked, it ran" : "I checked, it was sent"}
          </Button>
          <Button size="sm" icon="send" loading={working === "send"} disabled={api.busy} onClick={sendNow}>
            {tool ? "I checked, it did not run: call again" : "I checked, it was not sent: send it"}
          </Button>
        </>
      ) : (
        <Button size="sm" variant="primary" icon="refresh" loading={working === "retry"} disabled={api.busy} onClick={retry}>
          Try again
        </Button>
      )}
    </Frame>
  );
}
