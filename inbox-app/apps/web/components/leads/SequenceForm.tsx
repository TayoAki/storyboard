"use client";

import { DEFAULT_CLOSING_LINE, renderStep, SEQUENCE_LIMITS, STEP_PLACEHOLDERS, stepProblems, type StepInput } from "@app/core";
import type { Sequence } from "@app/db";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Alert, Button, Card, Checkbox, ComposeField, Dialog, Field, FormActions, Grid, IconButton, Input, NumberInput, Row, Select, Stack, Switch, useDisclosure } from "@/components/ui";
import { plural } from "@/components/people/format";
import { useSave } from "@/components/people/useSave";

type Step = StepInput & { key: string };
const DAYS = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]] as const;
const SAMPLE = { email: "dana@acme.example", name: "Dana Reed", company: "Acme" };

/** Write a sequence: its emails with the waits between them, and what it is allowed to do by itself. */
export function SequenceForm({ sequence, rules, people = 0, quiet }: { sequence?: Sequence; rules: { id: string; name: string; canSend: boolean }[]; /** Who is in it now. */ people?: number; quiet: string | null }) {
  const router = useRouter();
  const { save, busy, problem } = useSave();
  const preview = useDisclosure();
  const count = useRef(1);
  const [name, setName] = useState(sequence?.name ?? "");
  const [steps, setSteps] = useState<Step[]>(sequence ? sequence.steps.map((step) => ({ ...step, key: step.id })) : [{ key: "first", waitHours: 48, mode: "draft", subject: "", body: "" }]);
  const [auto, setAuto] = useState(sequence?.autoSend ?? false);
  const [cap, setCap] = useState(sequence?.dailyCap ?? 10);
  const [days, setDays] = useState<number[]>(sequence?.sendDays ?? [1, 2, 3, 4, 5]);
  const [from, setFrom] = useState(sequence?.sendFrom ?? "09:00");
  const [until, setUntil] = useState(sequence?.sendUntil ?? "17:00");
  const [closing, setClosing] = useState(sequence ? (sequence.closingLine ?? "") : DEFAULT_CLOSING_LINE);
  const [ruleId, setRuleId] = useState(sequence?.enrollRuleId ?? "");
  const [tried, setTried] = useState(false);

  const issues: Record<string, string> = { ...(tried ? stepProblems(steps) : {}), ...problem?.issues };
  const change = (key: string, patch: Partial<Step>) => setSteps((now) => now.map((step) => (step.key === key ? { ...step, ...patch } : step)));
  const shift = (index: number, by: number) => setSteps((now) => { const next = [...now]; const [step] = next.splice(index, 1); next.splice(index + by, 0, step!); return next; });
  const body = { name, autoSend: auto, dailyCap: cap, sendDays: days, sendFrom: from, sendUntil: until, closingLine: closing || null, enrollRuleId: ruleId || null, version: sequence?.version, steps: steps.map(({ key: _key, id, waitHours, mode, subject, body: text }) => ({ id, waitHours, mode, subject, body: text })) };
  let subject: string | null = null;
  const shown = steps.map((step) => { const text = renderStep(step, SAMPLE, { closingLine: closing, threadSubject: subject }); subject = text.subject; return text; });
  const rule = rules.find((entry) => entry.id === ruleId);

  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      setTried(true);
      if (Object.keys(stepProblems(steps)).length > 0) return;
      void save(sequence ? `/api/sequences/${sequence.id}` : "/api/sequences", { method: sequence ? "PUT" : "POST", body, done: sequence ? "Saved" : "Saved. Switch it on when you are ready.", goTo: (data) => `/leads/sequences/${sequence?.id ?? data.id}` });
    }}>
      <Stack gap={5}>
        {people > 0 && <Alert tone="info" title={`${plural(people, "person is", "people are")} in this sequence now`}>They keep their place and get the new text from their next step on. Nobody gets a step twice.</Alert>}
        <Card><Field label="Name" required error={issues.name}><Input value={name} maxLength={SEQUENCE_LIMITS.name} placeholder="After an enquiry" onChange={(event) => setName(event.target.value)} /></Field></Card>

        {steps.map((step, index) => {
          const at = `steps.${index}`;
          const whole = step.waitHours % 24 === 0;
          return (
            <Card key={step.key} title={`Step ${index + 1}`} actions={
              <Row gap={0} nowrap>
                <IconButton icon="chevron-up" label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => shift(index, -1)} /><IconButton icon="chevron-down" label={`Move step ${index + 1} down`} disabled={index === steps.length - 1} onClick={() => shift(index, 1)} />
                <IconButton icon="trash" label={`Take out step ${index + 1}`} disabled={steps.length === 1} onClick={() => setSteps(steps.filter((entry) => entry.key !== step.key))} />
              </Row>}>
              <Stack gap={4}>
                <Grid min={220}>
                  <Field label={index === 0 ? "Wait after they start" : "Wait after the step before"} error={issues[`${at}.wait`]}>
                    <Row gap={2} nowrap><NumberInput aria-label="How long" min={index === 0 ? 0 : 1} max={whole ? 90 : 2160} value={whole ? step.waitHours / 24 : step.waitHours} onChange={(event) => change(step.key, { waitHours: Math.max(0, Math.round(Number(event.target.value) || 0)) * (whole ? 24 : 1) })} /><Select aria-label="Days or hours" value={whole ? "days" : "hours"} style={{ width: "auto" }} onChange={(event) => change(step.key, { waitHours: event.target.value === "days" ? Math.max(1, Math.round(step.waitHours / 24)) * 24 : step.waitHours + (step.waitHours % 24 === 0 ? 1 : 0) })} options={[{ value: "days", label: "days" }, { value: "hours", label: "hours" }]} /></Row>
                  </Field>
                  <Field label="What happens then"><Select value={step.mode} onChange={(event) => change(step.key, { mode: event.target.value as Step["mode"] })} options={[{ value: "draft", label: "Make a draft for me to send" }, { value: "send", label: "Send it, when allowed" }]} /></Field>
                </Grid>
                <Field label="Subject" error={issues[`${at}.subject`]} hint={index === 0 ? undefined : "Leave it empty to answer in the same conversation."}><Input value={step.subject} maxLength={SEQUENCE_LIMITS.subject} onChange={(event) => change(step.key, { subject: event.target.value })} /></Field>
                <Field label="Email" error={issues[`${at}.body`]}><ComposeField value={step.body} minRows={5} maxLength={SEQUENCE_LIMITS.body} onChange={(text) => change(step.key, { body: text })} /></Field>
                <Row gap={1}><span className="ui-muted">Add:</span>{STEP_PLACEHOLDERS.map((entry) => <Button key={entry.token} size="sm" variant="ghost" title={entry.means} onClick={() => change(step.key, { body: `${step.body}${entry.token}` })}>{entry.token}</Button>)}</Row>
              </Stack>
            </Card>
          );
        })}
        {issues.steps && <Alert tone="bad">{issues.steps}</Alert>}
        <Row gap={2}><Button icon="plus" disabled={steps.length >= SEQUENCE_LIMITS.steps} onClick={() => setSteps([...steps, { key: `new${count.current++}`, waitHours: 96, mode: "draft", subject: "", body: "" }])}>Add a step</Button><Button icon="eye" onClick={preview.onOpen}>Preview</Button></Row>

        <Card title="How to stop" description="Added under every email. An answer of any kind ends the sequence, and “stop” also puts them on your do-not-contact list.">
          <Field label="Closing line" error={issues.closingLine}><Input value={closing} maxLength={SEQUENCE_LIMITS.closing} onChange={(event) => setClosing(event.target.value)} /></Field>
        </Card>

        <Card title="What it may do by itself">
          <Stack gap={4}>
            <Switch label="Let this sequence send without asking me" checked={auto} onChange={(event) => setAuto(event.target.checked)} hint="Only steps set to “Send it”, and only to leads that came from a trusted form tool, through a lead rule that may send by itself. For everybody else it makes a draft." />
            {auto && !steps.some((step) => step.mode === "send") && <Alert tone="info">No step is set to “Send it”, so all of them still only make drafts.</Alert>}
            {auto && !rules.some((entry) => entry.canSend) && <Alert tone="warn" title="Nothing can be sent yet">None of your lead rules may send by itself, so every step will make a draft.</Alert>}
            <Grid min={180}>
              <Field label="At most in 24 hours" error={issues.dailyCap}><NumberInput min={1} max={100} value={cap} onChange={(event) => setCap(Number(event.target.value))} /></Field>
              <Field label="Not before" error={issues.sendHours}><Input type="time" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
              <Field label="Not after"><Input type="time" value={until} onChange={(event) => setUntil(event.target.value)} /></Field>
            </Grid>
            <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
              <legend style={{ padding: 0, marginBottom: "var(--s-2)" }}>On these days</legend>
              <Row gap={3}>{DAYS.map(([value, label]) => <Checkbox key={value} label={label} checked={days.includes(value)} onChange={(event) => setDays(event.target.checked ? [...days, value] : days.filter((day) => day !== value))} />)}</Row>
              {issues.sendDays && <p role="alert" style={{ color: "var(--bad)", margin: "var(--s-2) 0 0" }}>{issues.sendDays}</p>}
            </fieldset>
            <p className="ui-muted" style={{ margin: 0 }}>The lead rule’s own daily limit counts too{quiet ? `, and your quiet hours (${quiet}) apply` : ""}.</p>
          </Stack>
        </Card>

        <Card title="Who starts by themselves">
          <Field label="Start for every new lead of" error={issues.enrollRuleId} hint={rules.length === 0 ? "You have no lead rule yet." : rule && !rule.canSend ? "This rule may not send by itself, so its leads get drafts." : rule ? "You can still add others yourself." : undefined}>
            <Select value={ruleId} onChange={(event) => setRuleId(event.target.value)} options={[{ value: "", label: "Nobody. I add people myself" }, ...rules.map((entry) => ({ value: entry.id, label: entry.name }))]} />
          </Field>
        </Card>
        <FormActions error={problem ? problem.message : tried && Object.keys(stepProblems(steps)).length > 0 ? "Some steps are not finished yet." : null}><Button type="submit" variant="primary" loading={busy}>{sequence ? "Save" : "Save sequence"}</Button><Button onClick={() => router.back()}>Cancel</Button></FormActions>
      </Stack>
      <Dialog open={preview.open} onClose={preview.onClose} size="lg" title="What they get" description="Filled in for Dana Reed at Acme, who is made up.">
        <Stack gap={5}>{shown.map((text, index) => <div key={steps[index]!.key}><strong style={{ overflowWrap: "anywhere" }}>{text.subject}</strong><div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: "var(--s-2)" }}>{text.body}</div></div>)}</Stack>
      </Dialog>
    </form>
  );
}
