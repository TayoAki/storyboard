"use client";

import { useState } from "react";
import { Alert, Button, Card, Checkbox, Field, FormActions, Grid, Input, LinkButton, Row, Spinner, Stack, Textarea, useApi } from "@/components/ui";
import { ResultDetail } from "./ResultDetail";
import { RuleSelect } from "./RuleSelect";
import { SAMPLE_EMAILS } from "./samples";
import { inProgress, rulesLabel, stuckInQueue, WORKER_HINT, type RuleOption } from "./types";
import { useRun } from "./useRun";

type Draft = { from: string; fromName: string; subject: string; body: string; authPass: boolean };
const EMPTY: Draft = { from: "", fromName: "", subject: "", body: "", authPass: true };

/** Type or paste one email and see what the rules would do with it. */
export function CustomTestForm({ rules }: { rules: RuleOption[] }) {
  const api = useApi();
  const [email, setEmail] = useState<Draft>(EMPTY);
  const [ruleId, setRuleId] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const { detail, unreachable } = useRun(runId, null, 700);

  const fromError = email.from && !/^\S+@\S+\.\S+$/.test(email.from.trim()) ? "Enter an email address, like name@example.com." : undefined;
  const ready = Boolean(email.from.trim()) && !fromError && Boolean(email.subject.trim() || email.body.trim());
  const set = (patch: Partial<Draft>) => setEmail((current) => ({ ...current, ...patch }));

  async function test() {
    setRunId(null);
    const result = await api.run<{ id: string }>("/api/lab/runs", {
      body: { kind: "custom", ruleId: ruleId || null, email: { ...email, from: email.from.trim(), fromName: email.fromName.trim() || undefined } },
    });
    if (result.ok) setRunId(result.data.id);
  }

  const run = detail?.run;
  const waiting = runId !== null && (!run || inProgress(run));
  const result = detail?.results[0];

  return (
    <Stack gap={5}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void test();
        }}
      >
        <Stack gap={4}>
          <Stack gap={2}>
            <span className="ui-muted">Start from an example, or type your own.</span>
            <Row role="group" aria-label="Example emails">
              {SAMPLE_EMAILS.map((sample) => (
                <Button key={sample.name} size="sm" onClick={() => setEmail({ from: sample.from, fromName: sample.fromName ?? "", subject: sample.subject, body: sample.body, authPass: sample.authPass })}>
                  {sample.name}
                </Button>
              ))}
            </Row>
          </Stack>
          <Grid min={240}>
            <Field label="From" required error={fromError}>
              <Input type="email" value={email.from} onChange={(event) => set({ from: event.target.value })} placeholder="name@example.com" />
            </Field>
            <Field label="Sender's name" optional>
              <Input value={email.fromName} onChange={(event) => set({ fromName: event.target.value })} />
            </Field>
          </Grid>
          <Field label="Subject">
            <Input value={email.subject} onChange={(event) => set({ subject: event.target.value })} />
          </Field>
          <Field label="Body" hint="Used for this test only. It is not saved with the result.">
            <Textarea rows={8} value={email.body} onChange={(event) => set({ body: event.target.value })} />
          </Field>
          <Grid min={260}>
            <Checkbox
              checked={email.authPass}
              onChange={(event) => set({ authPass: event.target.checked })}
              label="Authentication passed"
              hint="Untick to test a sender whose address may be forged."
            />
            <RuleSelect rules={rules} value={ruleId} onChange={setRuleId} />
          </Grid>
          <FormActions error={api.error}>
            <Button type="submit" variant="primary" icon="eye" loading={api.busy || waiting} disabled={!ready}>
              Test this email
            </Button>
            <Button onClick={() => { setEmail(EMPTY); setRunId(null); }}>Clear</Button>
          </FormActions>
        </Stack>
      </form>

      <div aria-live="polite">
        {waiting && <Spinner label="Checking the email against your rules" />}
        {waiting && unreachable && <Alert tone="warn" title="Cannot reach the server">The result has not arrived. Check your connection.</Alert>}
        {run && stuckInQueue(run) && <Alert tone="warn" title="Still waiting">{WORKER_HINT}</Alert>}
        {run?.status === "failed" && <Alert tone="bad" title="The test could not run">{run.error}</Alert>}
        {run?.status === "done" && result && (
          <Card title="Result" description={`${rulesLabel(run)}. Nothing was changed or sent.`} actions={<LinkButton size="sm" href={`/lab/runs/${run.id}`}>Open as a saved run</LinkButton>}>
            <ResultDetail result={result} showEmail={false} />
          </Card>
        )}
      </div>
    </Stack>
  );
}
