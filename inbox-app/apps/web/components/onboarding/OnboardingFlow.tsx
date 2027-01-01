"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Grid, LinkButton, Row, Stack, apiRequest, useToast } from "@/components/ui";
import { SampleStep, type SampleOption } from "./SampleStep";
import { StarterStep } from "./StarterStep";
import { TryStep } from "./TryStep";

const STEPS = [{ id: "rules", title: "Choose" }, { id: "sample", title: "Try on your mail" }, { id: "done", title: "Done" }] as const;
type StepId = (typeof STEPS)[number]["id"];
type SavedStep = StepId | "welcome" | "mailbox";

export type OnboardingProps = {
  account: { email: string; provider: string };
  displayName: string | null;
  progress: { step: SavedStep; sampleMessageId: string | null; completed: boolean };
  ruleNames: string[];
  sampleOptions: SampleOption[];
  /** The newest try-out over recent mail, so a reload shows it again. */
  runId: string | null;
};

/** What the app does alone, asks about and never does: one fold away from the decision it matters for. */
function Limits() {
  return (
    <details>
      <summary style={{ cursor: "pointer" }}>What it does by itself, and what it asks first</summary>
      <ul style={{ margin: "var(--s-3) 0 0", paddingLeft: "var(--s-5)", display: "grid", gap: "var(--s-2)" }}>
        <li><strong>By itself:</strong> adds labels, archives, stars, marks as read, and leaves a reply in your drafts. Each is listed in Activity with the reason and an Undo button.</li>
        <li><strong>Asks first:</strong> sending any email, anything the AI is not sure about, and everything a rule does if you set that rule to “always ask”.</li>
        <li><strong>Never:</strong> deletes an email for good, or sends text the AI wrote without you approving it.</li>
        <li>A rule can send by itself only if you wrote its text, fixed its recipient and switched that on for the rule. If the AI picked the rule it still asks, until you turn on auto mode in Settings.</li>
      </ul>
    </details>
  );
}

/** Setup: choose starter rules, see them work on the mail that is there, done. */
export function OnboardingFlow(props: OnboardingProps) {
  const router = useRouter();
  const toast = useToast();
  // "welcome" and "mailbox" were steps of their own once; both are part of the first one now.
  const [step, setStep] = useState<StepId>(props.progress.step === "welcome" || props.progress.step === "mailbox" ? "rules" : props.progress.step);
  const [runId, setRunId] = useState(props.runId);
  const [messageId, setMessageId] = useState(props.progress.sampleMessageId);
  const [leaving, setLeaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const index = STEPS.findIndex((entry) => entry.id === step);
  const sandbox = props.account.provider === "sandbox";

  /** Save progress. The step changes on screen at once; a failed save is reported but does not block the user. */
  const save = useCallback(
    async (patch: Record<string, unknown>) => {
      const result = await apiRequest("/api/onboarding", { method: "PATCH", body: patch });
      if (!result.ok) toast.error("Your place in the setup was not saved", result.error);
      return result.ok;
    },
    [toast],
  );
  // Move focus to the step's heading so keyboard and screen-reader users land on the new content.
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current !== step) heading.current?.focus();
    shown.current = step;
  }, [step]);
  const onSent = useCallback(
    (id: string | null) => {
      setMessageId(id);
      void save({ sampleMessageId: id });
    },
    [save],
  );
  const finish = useCallback(() => {
    setStep("done");
    void save({ completed: true }).then(() => router.refresh());
  }, [save, router]);

  async function skipAll() {
    setLeaving(true);
    if (await save({ skipped: true })) {
      router.push("/");
      router.refresh();
    } else setLeaving(false);
  }
  const title = (text: string) => <h2 ref={heading} tabIndex={-1} style={{ margin: 0, outline: "none" }}>{text}</h2>;

  return (
    <Stack gap={5}>
      <Row justify="between" gap={3}>
        <ol aria-label="Setup steps" style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)", listStyle: "none", margin: 0, padding: 0 }}>
          {STEPS.map((entry, position) => (
            <li key={entry.id} aria-current={position === index ? "step" : undefined}>
              <Badge tone={position < index ? "good" : position === index ? "accent" : "neutral"} icon={position < index ? "check" : undefined}>{position + 1}. {entry.title}</Badge>
            </li>
          ))}
        </ol>
        {step !== "done" && !props.progress.completed && <Button variant="ghost" size="sm" loading={leaving} onClick={skipAll}>Skip setup</Button>}
      </Row>

      {step === "rules" && (
        <Card>
          <Stack gap={4}>
            {title(props.displayName ? `${props.displayName}, what should be handled for you?` : "What should be handled for you?")}
            <p style={{ margin: 0 }}>These suit most inboxes. Untick what you do not want; you can change or remove any of them later. {sandbox ? `${props.account.email} is a practice mailbox inside this app: nothing it “sends” reaches anyone.` : `They will work on ${props.account.email}.`}</p>
            <StarterStep
              ruleNames={props.ruleNames}
              onReady={(id) => {
                setRunId(id);
                setStep("sample");
              }}
            />
            <Limits />
          </Stack>
        </Card>
      )}

      {step === "sample" && (
        <Card>
          <Stack gap={4}>
            {title("This is what your rules would do")}
            <TryStep runId={runId} sandbox={sandbox} onRun={setRunId} onFinish={finish} />
            {sandbox && (
              <details>
                <summary style={{ cursor: "pointer" }}>Or send yourself one test email</summary>
                <div style={{ marginTop: "var(--s-3)" }}><SampleStep options={props.sampleOptions} sandbox hasRules={props.ruleNames.length > 0} messageId={messageId} onSent={onSent} /></div>
              </details>
            )}
            <Row><Button variant="ghost" size="sm" icon="arrow-left" onClick={() => { setStep("rules"); void save({ step: "rules" }); }}>Back to the rules</Button></Row>
          </Stack>
        </Card>
      )}

      {step === "done" && (
        <Card>
          <Stack gap={4}>
            {title("You are set up")}
            <p style={{ margin: 0 }}>
              {props.ruleNames.length === 0
                ? "You have no rules yet, so the app will leave every email alone until you add one."
                : `${props.ruleNames.length} rule${props.ruleNames.length === 1 ? " is" : "s are"} on: ${props.ruleNames.join(", ")}. New email is handled as it arrives.`}
            </p>
            <Row><LinkButton href="/" variant="primary" size="lg" icon="home">Go to Today</LinkButton></Row>
            <Grid min={220}>
              <LinkButton href="/senders" icon="users" block>Unsubscribe from senders</LinkButton>
              <LinkButton href="/rules/new" icon="plus" block>Describe a rule of your own</LinkButton>
              <LinkButton href="/activity" icon="activity" block>See what was done, and undo</LinkButton>
            </Grid>
            <Row><Button variant="ghost" size="sm" icon="refresh" onClick={() => { setStep("rules"); void save({ completed: false, step: "rules" }).then(() => router.refresh()); }}>Go through the setup again</Button></Row>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
