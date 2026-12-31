"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Badge, Button, Card, Grid, Icon, LinkButton, ProgressBar, Row, Stack, apiRequest, useToast, type IconName } from "@/components/ui";
import { SampleStep, type SampleOption } from "./SampleStep";
import { TemplateGallery } from "./templates/TemplateGallery";

const STEPS = [
  { id: "welcome", title: "How it works" },
  { id: "mailbox", title: "Your mailbox" },
  { id: "rules", title: "Starter rules" },
  { id: "sample", title: "Try it" },
  { id: "done", title: "Done" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

export type OnboardingProps = {
  account: { email: string; provider: string };
  displayName: string | null;
  progress: { step: StepId; sampleMessageId: string | null; completed: boolean };
  ruleNames: string[];
  sampleOptions: SampleOption[];
};

function Promise3({ icon, tone, title, items }: { icon: IconName; tone: "good" | "warn" | "bad"; title: string; items: string[] }) {
  return (
    <Card tone={tone} title={<Row gap={2} nowrap><Icon name={icon} size={18} /><span>{title}</span></Row>} style={{ height: "100%" }}>
      <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
        {items.map((item) => (
          <li key={item} style={{ marginBottom: "var(--s-2)" }}>
            {item}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function OnboardingFlow(props: OnboardingProps) {
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState<StepId>(props.progress.step);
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

  const go = (next: StepId) => {
    setStep(next);
    void save(next === "done" ? { completed: true } : { step: next }).then(() => router.refresh());
  };
  // Move focus to the step's heading so keyboard and screen-reader users land on the new content.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else heading.current?.focus();
  }, [step]);

  const onSent = useCallback(
    (id: string | null) => {
      setMessageId(id);
      void save({ sampleMessageId: id });
    },
    [save],
  );

  async function skipAll() {
    setLeaving(true);
    if (await save({ skipped: true })) {
      router.push("/");
      router.refresh();
    } else setLeaving(false);
  }

  const back = index > 0 && step !== "done" ? <Button icon="arrow-left" onClick={() => go(STEPS[index - 1]!.id)}>Back</Button> : null;
  const next = (label: string, primary = true) => (
    <Button variant={primary ? "primary" : "secondary"} iconEnd="arrow-right" onClick={() => go(STEPS[index + 1]!.id)}>
      {label}
    </Button>
  );
  const footer = (main: ReactNode, skip?: ReactNode) => (
    <Row justify="between" gap={3}>
      <Row>{back}</Row>
      <Row>
        {skip}
        {main}
      </Row>
    </Row>
  );

  return (
    <Stack gap={5}>
      <Stack gap={3}>
        <ProgressBar label={`Step ${index + 1} of ${STEPS.length}: ${STEPS[index]!.title}`} value={index + 1} max={STEPS.length} />
        <Row justify="between" gap={3}>
          <ol aria-label="Setup steps" style={{ display: "flex", flexWrap: "wrap", gap: "var(--s-2)", listStyle: "none", margin: 0, padding: 0 }}>
            {STEPS.map((entry, position) => (
              <li key={entry.id} aria-current={position === index ? "step" : undefined}>
                <Badge tone={position < index ? "good" : position === index ? "accent" : "neutral"} icon={position < index ? "check" : undefined}>
                  {position + 1}. {entry.title}
                </Badge>
              </li>
            ))}
          </ol>
          {step !== "done" && !props.progress.completed && (
            <Button variant="ghost" size="sm" loading={leaving} onClick={skipAll}>
              Skip setup
            </Button>
          )}
        </Row>
      </Stack>

      {step === "welcome" && (
        <Card footer={footer(next("Continue"))}>
          <Stack gap={4}>
            <h2 ref={heading} tabIndex={-1} style={{ margin: 0, outline: "none" }}>
              {props.displayName ? `Welcome, ${props.displayName}` : "Welcome"}
            </h2>
            <p style={{ margin: 0 }}>
              This app applies rules to your email: “label receipts and archive them”, “star security alerts”. Before you turn anything on, here is exactly how far it will go
              on its own.
            </p>
            <Grid min={240}>
              <Promise3
                icon="check-circle" tone="good" title="Does without asking"
                items={["Adds labels, archives, stars and marks as read.", "Writes a draft reply and leaves it in your drafts.", "Every one of these is listed in Activity with the reason, and has an Undo button."]}
              />
              <Promise3
                icon="help" tone="warn" title="Asks you first"
                items={[
                  "Sending an email: replies, forwards and lead follow-ups wait in the review queue, unless you set that rule up to send on its own (see below).",
                  "Anything the AI is not sure about.",
                  "Everything a rule does, if you set that rule to “always ask”.",
                ]}
              />
              <Promise3
                icon="lock" tone="bad" title="Never does"
                items={["Deletes an email for good.", "Sends text the AI wrote without you approving it."]}
              />
            </Grid>
            <p className="ui-muted" style={{ margin: 0 }}>
              One exception you control: a rule can send on its own only if you wrote its text and fixed its recipient yourself, and you switched that rule to “can send by
              itself”. If the AI picked the rule it still asks, until you turn on auto mode in Settings. No starter rule does this unless you fill in those details.
            </p>
          </Stack>
        </Card>
      )}

      {step === "mailbox" && (
        <Card footer={footer(next("Continue"))}>
          <Stack gap={4}>
            <h2 ref={heading} tabIndex={-1} style={{ margin: 0, outline: "none" }}>
              Your mailbox
            </h2>
            <Row gap={3} align="start">
              <Badge tone="good" icon="check">
                Connected
              </Badge>
              <div>
                <strong>{props.account.email}</strong>
                <div className="ui-muted">{sandbox ? "Practice mailbox (sandbox)" : props.account.provider}</div>
              </div>
            </Row>
            {sandbox && (
              <p style={{ margin: 0 }}>
                You are set up with a practice mailbox that lives inside this app. Rules work on it exactly as they would on a real one, and nothing leaves the app: an email
                it “sends” goes nowhere. It is the safe place to see what a rule does.
              </p>
            )}
            <Alert tone="info" title="Connecting a real Gmail mailbox is not available yet">
              It will work through Composio, a separate service: you will approve access on a Google screen that shows Composio’s name, and your email will pass through
              Composio on its way here. Until then, everything in this setup uses the practice mailbox.
            </Alert>
            <Row>
              <LinkButton href="/settings?tab=mailbox" size="sm" variant="ghost" iconEnd="arrow-right">
                More about mailbox connections
              </LinkButton>
            </Row>
          </Stack>
        </Card>
      )}

      {step === "rules" && (
        <Card footer={footer(next(props.ruleNames.length ? "Continue" : "Continue without rules", props.ruleNames.length > 0))}>
          <Stack gap={4}>
            <h2 ref={heading} tabIndex={-1} style={{ margin: 0, outline: "none" }}>
              Choose starter rules
            </h2>
            <p style={{ margin: 0 }}>
              Add the ones that fit your inbox; two or three is a good start. Each card says what the rule looks for and what it does. You can change or remove any of them
              later under Rules.
            </p>
            <p style={{ margin: 0 }} role="status">
              <strong>{props.ruleNames.length === 0 ? "You have no rules yet." : `You have ${props.ruleNames.length} rule${props.ruleNames.length === 1 ? "" : "s"}: ${props.ruleNames.join(", ")}.`}</strong>
            </p>
            <TemplateGallery existingRuleNames={props.ruleNames} showExamples={false} />
          </Stack>
        </Card>
      )}

      {step === "sample" && (
        <Card footer={footer(next(messageId ? "Finish" : "Finish without trying", Boolean(messageId)))}>
          <Stack gap={4}>
            <h2 ref={heading} tabIndex={-1} style={{ margin: 0, outline: "none" }}>
              Watch a rule work
            </h2>
            <p style={{ margin: 0 }}>Send a test email into your practice mailbox and see what your rules do with it. The result below is read live from the app’s records.</p>
            <SampleStep options={props.sampleOptions} sandbox={sandbox} hasRules={props.ruleNames.length > 0} messageId={messageId} onSent={onSent} />
          </Stack>
        </Card>
      )}

      {step === "done" && (
        <Card>
          <Stack gap={4}>
            <h2 ref={heading} tabIndex={-1} style={{ margin: 0, outline: "none" }}>
              You are set up
            </h2>
            <p style={{ margin: 0 }}>
              {props.ruleNames.length === 0
                ? "You have no rules yet, so the app will leave every email alone until you add one."
                : `${props.ruleNames.length} rule${props.ruleNames.length === 1 ? " is" : "s are"} on: ${props.ruleNames.join(", ")}. New email is handled as it arrives.`}
            </p>
            <Grid min={220}>
              <LinkButton href="/" icon="activity" block>Activity: what was done, with undo</LinkButton>
              <LinkButton href="/review" icon="check-circle" block>Review queue: what needs your yes</LinkButton>
              <LinkButton href="/rules" icon="filter" block>Rules: change or add your own</LinkButton>
              <LinkButton href="/templates" icon="star" block>More starter rules</LinkButton>
            </Grid>
            <Row>
              <Button
                variant="ghost"
                size="sm"
                icon="refresh"
                onClick={() => {
                  setStep("welcome");
                  void save({ completed: false, step: "welcome" }).then(() => router.refresh());
                }}
              >
                Go through the setup again
              </Button>
            </Row>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
