"use client";

import { ONBOARDING_STEPS, SETUP_ROLES, type OnboardingStep } from "@app/core";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScenePlayer } from "@/components/film/ScenePlayer";
import { Alert, Button, Icon, IconButton, ThemeToggle, apiRequest, useApi, useToast, type IconName } from "@/components/ui";
import { CategoriesStep, type Choices } from "./steps/CategoriesStep";
import { Answer, Centred, Continue, Split } from "./steps/Frame";
import { SortedStep } from "./steps/SortedStep";
import { UnsubscribeStep, type Unread } from "./steps/UnsubscribeStep";

export type OnboardingProps = {
  provider: string;
  name: string | null;
  progress: { step: OnboardingStep; role: string | null; completed: boolean };
  choices: Choices;
  unread: Unread[];
  /** The newest try-out over recent mail, so a reload shows it again. */
  runId: string | null;
};
/** The newest emails that are looked at on the last step. */
const LOOK_AT = 50;
const STEPS: OnboardingStep[] = ONBOARDING_STEPS.filter((step) => step !== "done");

/** Setup, one screen at a time: what the app does, what you do, how your mail is organised, and then your own inbox, sorted. */
export function OnboardingFlow(props: OnboardingProps) {
  const router = useRouter();
  const toast = useToast();
  const api = useApi();
  const asked = useSearchParams().get("step") as OnboardingStep | null;
  // The address names the step, so the browser's own Back goes one question back.
  const saved = props.progress.step === "done" ? "welcome" : props.progress.step;
  const step = asked && STEPS.includes(asked) ? asked : saved;
  const [role, setRole] = useState(props.progress.role);
  const [choices, setChoices] = useState(props.choices);
  const [runId, setRunId] = useState(props.runId);
  const [leaving, setLeaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // Keyboard and screen-reader users land on the new question.
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current !== step) {
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    }
    shown.current = step;
  }, [step]);

  const save = useCallback(async (patch: Record<string, unknown>) => {
    const result = await apiRequest("/api/onboarding", { method: "PATCH", body: patch });
    if (!result.ok) toast.error("Your place in the setup was not saved", result.error);
    return result.ok;
  }, [toast]);
  const go = useCallback((next: OnboardingStep, patch: Record<string, unknown> = {}) => {
    window.history.pushState(null, "", `/onboarding?step=${next}`);
    void save({ step: next, ...patch });
  }, [save]);
  // Without a category for emails to answer there is nothing to write drafts for.
  const steps = STEPS.filter((entry) => entry !== "replies" || choices.reply !== "none");
  const at = steps.indexOf(step);
  const next = () => go(steps[at + 1]!);

  const look = useCallback(async () => {
    const result = await apiRequest<{ id: string }>("/api/lab/runs", { body: { kind: "recent", limit: LOOK_AT } });
    if (result.ok) setRunId(result.data.id);
    else toast.error("Your mail could not be looked at", result.error);
    return result.ok;
  }, [toast]);
  /** The last answer is in: look through the mail while the next screen is read. */
  const answered = () => { setRunId(null); void look(); next(); };

  async function answerDrafts(drafts: boolean) {
    if ((await api.run("/api/onboarding/start", { body: { drafts }, refresh: false })).ok) answered();
  }
  async function leave(patch: Record<string, unknown>) {
    setLeaving(true);
    if (await save(patch)) {
      router.push("/");
      router.refresh();
    } else setLeaving(false);
  }

  return (
    <div className="ob" data-step={step}>
      <header className="ob-top">
        {at > 0 ? <IconButton icon="arrow-left" label="Back" onClick={() => go(steps[at - 1]!)} /> : <span className="ui-brand"><span className="ui-brand-mark" aria-hidden="true"><Icon name="mail" size={16} /></span><span className="ui-brand-name">Inbox app</span></span>}
        <div className="ob-progress-line" role="progressbar" aria-label="Setup" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={at + 1}><i style={{ width: `${((at + 1) / steps.length) * 100}%` }} /></div>
        <Button variant="ghost" size="sm" loading={leaving} onClick={() => void leave(props.progress.completed ? {} : { skipped: true })}>{props.progress.completed ? "Close" : "Skip setup"}</Button>
        <ThemeToggle />
      </header>

      <div key={step} className="ob-step">
        {step === "welcome" && (
          <Centred heading={heading} icon="mail" title={props.name ? `Welcome, ${props.name}` : "Welcome"} text="Your inbox is about to look after itself: sorted as mail arrives, answers drafted, clutter gone. Nothing is ever sent without you.">
            <Continue onClick={next}>Show me how</Continue>
          </Centred>
        )}
        {step === "sorted" && <Centred heading={heading} art={<ScenePlayer scene="sorted" />} title="Every email finds its place" text="Each one gets a label as it arrives, and the noise leaves your inbox by itself."><Continue onClick={next} /></Centred>}
        {step === "chat" && <Centred heading={heading} art={<ScenePlayer scene="chat" />} title="Ask, and it is done" text="Tidy up, find something or change a rule by writing one sentence to the assistant."><Continue onClick={next} /></Centred>}
        {step === "voice" && <Centred heading={heading} art={<ScenePlayer scene="voice" />} title="Or just say it" text="Hold a button and talk: put an email away, answer it, or have your whole inbox read to you."><Continue onClick={next} /></Centred>}
        {step === "drafts" && <Centred heading={heading} art={<ScenePlayer scene="draft" />} title="The answer is already written" text="When somebody needs a reply, a draft in your words is waiting. You read it and press Send."><Continue onClick={next} /></Centred>}
        {step === "unsubscribe" && <UnsubscribeStep heading={heading} senders={props.unread} onNext={next} />}
        {step === "role" && (
          <Centred wide heading={heading} icon="user" title="What do you do?" text="It decides which extra categories we suggest. Nothing else.">
            <div className="ob-roles">
              {SETUP_ROLES.map((entry) => <Answer key={entry.id} icon={entry.icon as IconName} chosen={role === entry.id} onClick={() => { setRole(entry.id); go(steps[at + 1]!, { role: entry.id }); }}>{entry.name}</Answer>)}
            </div>
            <Button variant="ghost" onClick={next}>Skip this question</Button>
          </Centred>
        )}
        {step === "categories" && <CategoriesStep heading={heading} role={role} choices={choices} onChange={setChoices} onDone={choices.reply === "none" ? answered : next} />}
        {step === "replies" && (
          <Split heading={heading} icon="edit" title="Should we draft replies for you?" text="When an email needs an answer, one is written in your tone and kept in your drafts. It learns from how you write." side={<ScenePlayer scene="draft" />}>
            <div className="ob-answers">
              <Answer icon="check" disabled={api.busy} onClick={() => void answerDrafts(true)}>Yes, write drafts</Answer>
              <Answer icon="close" disabled={api.busy} onClick={() => void answerDrafts(false)}>No, I write my own</Answer>
            </div>
            {api.error && <Alert tone="bad" title="Your answer was not saved">{api.error}</Alert>}
          </Split>
        )}
        {step === "custom" && (
          <Split heading={heading} icon="zap" title="Anything else? Just say it" text="The basics are set. Beyond them, a rule is one sentence, such as:" side={<ScenePlayer scene="rule" />}>
            <ul className="ob-examples">
              <li>Send receipts to my accountant and file them away</li>
              <li>Star anything from my daughter’s school</li>
              <li>Archive newsletters after a week</li>
            </ul>
            <p className="ob-calm"><Icon name="plus" size={16} />You write your own under Rules, or ask the assistant to.</p>
            <Continue onClick={next} />
          </Split>
        )}
        {step === "sample" && <SortedStep heading={heading} runId={runId} sandbox={props.provider === "sandbox"} onRun={look} onFinish={() => void leave({ completed: true })} />}
      </div>
    </div>
  );
}
