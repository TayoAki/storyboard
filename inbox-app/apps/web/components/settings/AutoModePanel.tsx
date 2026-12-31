"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Badge, Button, Card, Field, FormActions, NumberInput, Row, Stack, useConfirm, useToast } from "@/components/ui";
import type { Limits, SettingsView } from "./shared";
import { useSaveSettings } from "./useSaveSettings";

export type AutoModeView = { rules: { id: string; name: string; maySend: boolean }[]; sentToday: number };

/** Lets emails of rules the AI chose go out without approval. What it allows is decided in packages/core/src/policy.ts. */
export function AutoModePanel({ settings, limits, auto }: { settings: SettingsView; limits: Limits; auto: AutoModeView }) {
  const saver = useSaveSettings();
  const toast = useToast();
  const confirm = useConfirm();
  const [sure, setSure] = useState(String(Math.round(settings.autoModeConfidence * 100)));
  const [cap, setCap] = useState(String(settings.autoModeDailyCap));
  const values = { autoModeConfidence: Number(sure) / 100, autoModeDailyCap: Number(cap) };
  const dirty = values.autoModeConfidence !== settings.autoModeConfidence || values.autoModeDailyCap !== settings.autoModeDailyCap;
  const on = settings.autoMode;
  const able = auto.rules.filter((rule) => rule.maySend);
  const asking = auto.rules.filter((rule) => !rule.maySend);

  async function turn(next: boolean) {
    if (next && !(await confirm({
      title: "Turn on auto mode?",
      message: `Emails can then leave without you seeing them, up to ${values.autoModeDailyCap} in 24 hours. The AI sometimes picks the wrong rule, and a sent email cannot be taken back.`,
      confirmLabel: "Turn on auto mode", danger: true,
    }))) return;
    if (await saver.save(next ? { autoMode: true, ...values } : { autoMode: false })) toast.success(next ? "Auto mode is on" : "Auto mode is off", next ? undefined : "Emails still on their way now wait for your approval.");
  }

  const links = (rules: AutoModeView["rules"]) => rules.map((rule, index) => <span key={rule.id}>{index > 0 && ", "}<Link href={`/rules/${rule.id}`}>{rule.name}</Link></span>);
  const percent = (value: number) => Math.round(value * 100);
  return (
    <Card title="Auto mode" description="Lets the app send without your approval when the AI chose the rule. Without it, those emails always wait in the review queue." actions={<Badge tone={on ? "warn" : "neutral"}>{on ? "On" : "Off"}</Badge>}>
      <form onSubmit={(event) => { event.preventDefault(); void saver.save(values).then((ok) => { if (ok) toast.success("Auto mode limits saved"); }); }}>
        <Stack gap={4}>
          <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
            <li><strong>Sends:</strong> your fixed replies, forwards to the address in the rule, and your lead email to a lead who wrote to you directly.</li>
            <li><strong>Only for</strong> rules you set to “Also send on its own when the safety checks pass”, and only when the sender’s address is confirmed as genuine.</li>
            <li><strong>Still waits:</strong> any text the AI wrote, a lead whose address is only named in the email, a rule carried on from earlier in a conversation, a sender the AI sorted into a category, and calls to connected tools.</li>
          </ul>
          <Row gap={4}>
            <Field label="How sure the AI must be before it sends (%)" hint={`From ${percent(limits.autoModeConfidence.min)} to ${percent(limits.autoModeConfidence.max)}. In our tests the AI was right 142 of 153 times at 90 or more, but only 15 of 29 times from 80 to 90.`} error={saver.issues.autoModeConfidence}>
              <NumberInput min={percent(limits.autoModeConfidence.min)} max={percent(limits.autoModeConfidence.max)} step={1} value={sure} onChange={(event) => { setSure(event.target.value); saver.clearIssue("autoModeConfidence"); }} />
            </Field>
            <Field label="Most emails in 24 hours" hint={`From ${limits.autoModeDailyCap.min} to ${limits.autoModeDailyCap.max}. After that they wait for you. A lead rule’s own daily cap applies too.`} error={saver.issues.autoModeDailyCap}>
              <NumberInput min={limits.autoModeDailyCap.min} max={limits.autoModeDailyCap.max} step={1} value={cap} onChange={(event) => { setCap(event.target.value); saver.clearIssue("autoModeDailyCap"); }} />
            </Field>
          </Row>
          {able.length > 0
            ? <p style={{ margin: 0 }}>{on ? "Working for" : "Would work for"}: {links(able)}.</p>
            : <Alert tone="info" title="No rule can use this yet">Auto mode needs a rule that describes the email in your own words, sends something, and is allowed to send.</Alert>}
          {asking.length > 0 && <p className="ui-muted" style={{ margin: 0 }}>Still asks first, because of the rule’s own trust level: {links(asking)}.</p>}
          {(on || auto.sentToday > 0) && <p style={{ margin: 0 }}>Used in the last 24 hours: <strong>{auto.sentToday}</strong> of {settings.autoModeDailyCap}.</p>}
          <FormActions error={saver.error}>
            {dirty && on && <Button type="submit" loading={saver.busy}>Save limits</Button>}
            <Button variant={on ? "danger" : "primary"} loading={saver.busy} onClick={() => void turn(!on)}>{on ? "Turn off auto mode" : "Turn on auto mode"}</Button>
          </FormActions>
        </Stack>
      </form>
    </Card>
  );
}
