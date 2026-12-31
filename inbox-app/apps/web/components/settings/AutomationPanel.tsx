"use client";

import { useState } from "react";
import { Button, Card, Field, FormActions, Input, NumberInput, ProgressBar, Stack, useToast } from "@/components/ui";
import { NotAppliedYet, number, type DeploymentView, type Limits, type SettingsView } from "./shared";
import { useSaveSettings } from "./useSaveSettings";

/** In plain words, what a threshold value means for the user's mail. */
function thresholdMeaning(value: number, limits: Limits["confidenceThreshold"]): string {
  if (!Number.isFinite(value) || value < limits.min || value > limits.max) return `Choose a value from ${limits.min} to ${limits.max}.`;
  const percent = Math.round(value * 100);
  const tail = value >= 0.85 ? "Expect more emails in the review queue and fewer wrong moves." : value <= 0.6 ? "Expect fewer emails in the review queue and more wrong moves to undo." : "A middle setting.";
  return `When the AI picks a rule and is less than ${percent}% sure, the rule's actions wait in the review queue instead of running. ${tail}`;
}

export function AutomationPanel({ settings, limits, deployment, tokensToday }: { settings: SettingsView; limits: Limits; deployment: DeploymentView; tokensToday: number }) {
  const saver = useSaveSettings();
  const toast = useToast();
  const [threshold, setThreshold] = useState(String(settings.confidenceThreshold));
  const [budget, setBudget] = useState(settings.dailyTokenBudget === null ? "" : String(settings.dailyTokenBudget));
  const thresholdValue = Number(threshold);
  const budgetValue = budget.trim() === "" ? null : Number(budget.replaceAll(",", ""));
  const dirty = thresholdValue !== settings.confidenceThreshold || budgetValue !== settings.dailyTokenBudget;

  async function save() {
    const ok = await saver.save({ confidenceThreshold: thresholdValue, dailyTokenBudget: budgetValue });
    if (ok) toast.success("Automation settings saved");
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Stack gap={5}>
        <Card title="How sure the AI must be" description="Only matters for rules the AI decides. Rules with fixed conditions (a sender, words in the subject) always run and are not affected.">
          <Stack gap={4}>
            <Field label="Confidence needed to act without asking" hint={`From ${limits.confidenceThreshold.min} to ${limits.confidenceThreshold.max}. The usual value is ${limits.confidenceThreshold.default}.`} error={saver.issues.confidenceThreshold}>
              <NumberInput
                min={limits.confidenceThreshold.min}
                max={limits.confidenceThreshold.max}
                step={0.05}
                value={threshold}
                onChange={(event) => {
                  setThreshold(event.target.value);
                  saver.clearIssue("confidenceThreshold");
                }}
              />
            </Field>
            <p style={{ margin: 0 }} aria-live="polite">
              {thresholdMeaning(thresholdValue, limits.confidenceThreshold)}
            </p>
            <ul className="ui-muted" style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
              <li>Raise it if the AI files emails under the wrong rule: more will wait for your approval.</li>
              <li>Lower it if the review queue fills with decisions you always approve: more will run on their own, and stay undoable.</li>
              <li>Whatever the value, the AI alone can never make the app send an email.</li>
            </ul>
            <NotAppliedYet>
              The mail worker does not read this value yet. Until it does, it uses the deployment’s threshold, currently {deployment.confidenceThreshold}.
            </NotAppliedYet>
          </Stack>
        </Card>

        <Card title="Daily token budget" description="A token is roughly three quarters of a word sent to or received from the AI. A budget caps what one day of email can cost.">
          <Stack gap={4}>
            <Field label="Most tokens to use in one day" optional hint={`Leave empty for no budget. From ${number(limits.dailyTokenBudget.min)} to ${number(limits.dailyTokenBudget.max)}.`} error={saver.issues.dailyTokenBudget}>
              <Input
                inputMode="numeric"
                value={budget}
                placeholder="No budget"
                onChange={(event) => {
                  setBudget(event.target.value.replace(/[^\d,]/g, ""));
                  saver.clearIssue("dailyTokenBudget");
                }}
              />
            </Field>
            {settings.dailyTokenBudget !== null ? (
              <ProgressBar
                label={`Used today: ${number(tokensToday)} of ${number(settings.dailyTokenBudget)} tokens`}
                value={tokensToday}
                max={settings.dailyTokenBudget}
                tone={tokensToday >= settings.dailyTokenBudget ? "bad" : tokensToday >= settings.dailyTokenBudget * 0.8 ? "warn" : "accent"}
              />
            ) : (
              <p style={{ margin: 0 }}>
                Used today: <strong>{number(tokensToday)}</strong> tokens (since midnight, {settings.timezone.replaceAll("_", " ")} time).
              </p>
            )}
            <NotAppliedYet>
              Today’s count above is real, but the mail worker does not stop at the budget yet. When it does, emails that need the AI after the budget is used will wait in the
              review queue instead; fixed-condition rules will keep running.
            </NotAppliedYet>
          </Stack>
        </Card>

        <FormActions error={saver.error}>
          <Button type="submit" variant="primary" loading={saver.busy} disabled={!dirty}>
            Save
          </Button>
        </FormActions>
      </Stack>
    </form>
  );
}
