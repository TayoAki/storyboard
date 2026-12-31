"use client";

import { useState } from "react";
import { usePolling } from "@/components/assistant/usePolling";
import {
  Alert, Button, Card, CodeBlock, Collapsible, CopyButton, DiffView, ErrorState, Field, FormActions, Grid, Input, Row, Select, Skeleton, Spinner, Stack, Textarea, useApi,
} from "@/components/ui";
import { SuppliedList, type SuppliedView } from "./SuppliedList";

type Item = { kind: "reply" | "fact"; id: string; title: string; matched: string[]; onlyIfAsked?: boolean };
type Run = {
  id: string; status: "working" | "ready" | "failed"; withProfile: string | null; withoutProfile: string | null;
  supplied: { profile: boolean; replies: Item[]; facts: Item[] }; contextChars: number; error: string | null;
};
export type GuidanceOption = { id: string; label: string; guidance: string };

const SAMPLES = [
  { label: "Opening hours", fromName: "Dana Reyes", subject: "Opening hours", body: "Hi,\n\nAre you open on Saturday? I would like to come by around 10.\n\nThanks,\nDana" },
  { label: "Price question", fromName: "Tom Avery", subject: "Quote?", body: "Hello,\n\nHow much do you charge, and how soon could you start?\n\nTom" },
  { label: "Complaint", fromName: "Maria Lindqvist", subject: "Still waiting", body: "Hi,\n\nI ordered two weeks ago and nothing has arrived. Can I get my money back?\n\nMaria" },
  { label: "In Spanish", fromName: "Lucía Ortega", subject: "Horario", body: "Hola,\n\n¿Cuál es su horario? ¿Abren los sábados?\n\nGracias,\nLucía" },
];
const CUSTOM = "custom";

/** Paste an email and see the draft the app would write, with the profile and without it. Nothing is saved to the mailbox. */
export function Playground({ guidance, profileOn, hasProfile }: { guidance: GuidanceOption[]; profileOn: boolean; hasProfile: boolean }) {
  const api = useApi();
  const [fromName, setFromName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [choice, setChoice] = useState(guidance[0]?.id ?? CUSTOM);
  const [custom, setCustom] = useState("");
  const [run, setRun] = useState<Run | null>(null);

  const { slow } = usePolling<{ run: Run }>(run?.status === "working" ? `/api/drafting/playground/${run.id}` : null, (data) => {
    if (data.run.status === "working") return false;
    setRun(data.run);
    return true;
  });
  const busy = run?.status === "working";
  const chosen = choice === CUSTOM ? custom : guidance.find((entry) => entry.id === choice)?.guidance ?? "";

  async function start() {
    const result = await api.run<{ id: string }>("/api/drafting/playground", { body: { fromName: fromName || null, subject, body, guidance: chosen || null }, refresh: false });
    if (result.ok) setRun({ id: result.data.id, status: "working", withProfile: null, withoutProfile: null, supplied: { profile: false, replies: [], facts: [] }, contextChars: 0, error: null });
  }

  const supplied: SuppliedView | null = run?.status === "ready" ? { profile: run.supplied.profile, items: [...run.supplied.replies, ...run.supplied.facts] } : null;
  const identical = run?.status === "ready" && run.withProfile === run.withoutProfile;

  return (
    <Stack gap={5}>
      {!profileOn && <Alert tone="warn" title="Your profile is switched off">Both drafts will be the same until you switch it on under “Writing profile”.</Alert>}
      {profileOn && !hasProfile && <Alert title="Nothing to compare yet">Fill in your writing profile, or add a saved reply or a fact, to see a difference.</Alert>}
      <Card>
        <form onSubmit={(event) => { event.preventDefault(); if (body.trim()) void start(); }}>
          <Stack gap={4}>
            <Row gap={2} role="group" aria-label="Sample emails">
              <span className="ui-muted">Try a sample:</span>
              {SAMPLES.map((sample) => (
                <Button key={sample.label} size="sm" disabled={busy} onClick={() => { setFromName(sample.fromName); setSubject(sample.subject); setBody(sample.body); }}>{sample.label}</Button>
              ))}
            </Row>
            <Grid>
              <Field label="From" optional hint="The sender's name."><Input value={fromName} maxLength={80} disabled={busy} onChange={(event) => setFromName(event.target.value)} /></Field>
              <Field label="Subject" optional><Input value={subject} maxLength={300} disabled={busy} onChange={(event) => setSubject(event.target.value)} /></Field>
            </Grid>
            <Field label="The email to answer" required hint="Paste or type it. It is used for this one trial and not kept.">
              <Textarea rows={7} value={body} maxLength={8000} disabled={busy} onChange={(event) => setBody(event.target.value)} />
            </Field>
            <Grid>
              <Field label="Guidance" hint="What a rule tells the draft to do. Pick one of your rules, or write your own.">
                <Select value={choice} disabled={busy} onChange={(event) => setChoice(event.target.value)} options={[...guidance.map((entry) => ({ value: entry.id, label: entry.label })), { value: CUSTOM, label: guidance.length ? "Write my own" : "No rule guidance (write your own)" }]} />
              </Field>
              {choice === CUSTOM ? (
                <Field label="Your guidance" optional><Input value={custom} maxLength={1000} disabled={busy} placeholder="Short and friendly" onChange={(event) => setCustom(event.target.value)} /></Field>
              ) : (
                <div><div className="ui-muted">This rule says</div><p style={{ margin: "var(--s-1) 0 0", overflowWrap: "anywhere" }}>{chosen}</p></div>
              )}
            </Grid>
            <FormActions error={api.error}>
              <Button type="submit" variant="primary" icon="zap" loading={busy || api.busy} disabled={!body.trim()}>Write the drafts</Button>
              <span className="ui-muted">Nothing is saved to your mailbox and nothing is sent.</span>
            </FormActions>
          </Stack>
        </form>
      </Card>

      {busy && (
        <Card aria-busy="true">
          <Stack gap={3}>
            <Spinner label="Writing two drafts" />
            <Skeleton lines={4} />
            {slow && <span className="ui-muted">Still working. This needs the worker to be running.</span>}
          </Stack>
        </Card>
      )}
      {run?.status === "failed" && <ErrorState title="The drafts could not be written" message={run.error ?? "Something went wrong."} action={<Button onClick={start}>Try again</Button>} />}

      {run?.status === "ready" && supplied && (
        <Stack gap={4}>
          <Grid min={300} gap={4}>
            <Card fill title="With your profile" description="What the app would save as a draft.">
              <CodeBlock aria-label="Draft with your profile" data-draft="with" actions={<CopyButton text={run.withProfile ?? ""} />}>{run.withProfile}</CodeBlock>
            </Card>
            <Card fill title="Without your profile" description="From the email and the guidance alone.">
              <CodeBlock aria-label="Draft without your profile" data-draft="without">{run.withoutProfile}</CodeBlock>
            </Card>
          </Grid>
          {identical && <Alert title="The two drafts are the same">Nothing from your settings applied to this email.</Alert>}
          <Card title="What the draft was given" description={run.contextChars > 0 ? `${run.contextChars.toLocaleString("en-US")} characters from your settings went to the AI with this email.` : undefined}>
            <SuppliedList supplied={supplied} empty="Nothing from your settings was given to this draft." />
          </Card>
          {!identical && (
            <Collapsible title="Show what changed, word by word">
              <DiffView before={run.withoutProfile ?? ""} after={run.withProfile ?? ""} beforeLabel="Without your profile" afterLabel="With your profile" />
            </Collapsible>
          )}
        </Stack>
      )}
    </Stack>
  );
}
