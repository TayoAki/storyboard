"use client";

import type { EvalRun, EvalSuite } from "@app/db";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Alert, apiRequest, Button, Card, DescriptionList, Field, FormActions, Grid, Input, NumberInput, RadioGroup, Row, Spinner, Stack, useApi } from "@/components/ui";

type Suite = { value: EvalSuite; label: string; hint: string; cases: number };
type Budget = { limit: number | null; used: number };
const number = (value: number) => value.toLocaleString("en");

/** Choose a suite and a model, see what the run would use, then start it. Nothing is sent to a model before the last step. */
export function NewRunForm({ suites, defaultModel, defaultThreshold, limits, budget }: { suites: Suite[]; defaultModel: string; defaultThreshold: number; limits: { min: number; max: number }; budget: Budget }) {
  const api = useApi();
  const router = useRouter();
  const [suite, setSuite] = useState<EvalSuite>(suites[0]!.value);
  const [scope, setScope] = useState("sample");
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<EvalRun | null>(null);
  const [slow, setSlow] = useState(false);
  const total = suites.find((item) => item.value === suite)!.cases;

  useEffect(() => {
    if (!runId || run) return;
    let tries = 0;
    const timer = setInterval(async () => {
      const result = await apiRequest<{ run: EvalRun }>(`/api/evals/${runId}`, { method: "GET" });
      if (result.ok && result.data.run.status !== "estimating") setRun(result.data.run);
      if (++tries === 12) setSlow(true);
    }, 700);
    return () => clearInterval(timer);
  }, [runId, run]);

  async function estimate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const result = await api.run<{ id: string }>("/api/evals", {
      refresh: false,
      body: { suite, model: String(form.get("model") ?? ""), threshold: Number(form.get("threshold")), limit: scope === "all" ? null : Number(form.get("limit")) },
    });
    if (result.ok) {
      setSlow(false);
      setRunId(result.data.id);
    }
  }
  async function change() {
    // The estimate was only a question: leave no half-made run behind.
    if (runId) await apiRequest(`/api/evals/${runId}`, { method: "DELETE" });
    setRunId(null);
    setRun(null);
  }
  async function start() {
    const result = await api.run(`/api/evals/${runId}`, { body: { action: "start" }, refresh: false });
    if (result.ok) router.push(`/evals/${runId}`);
  }

  const cost = run?.estimate ? run.estimate.tokensIn + run.estimate.tokensOut : 0;
  const left = budget.limit === null ? null : Math.max(0, budget.limit - budget.used);

  return (
    <Stack gap={5}>
      <form onSubmit={estimate} hidden={runId !== null}>
        <Card>
          <Stack gap={5}>
            <RadioGroup label="What to measure" name="suite" value={suite} onChange={(value) => setSuite(value as EvalSuite)} options={suites} />
            <RadioGroup label="How many cases" name="scope" value={scope} onChange={setScope} inline options={[{ value: "sample", label: "A sample" }, { value: "all", label: `All ${total}` }]} />
            <Grid>
              {scope === "sample" && (
                <Field label="Cases in the sample" hint="Spread over every category. The same number always gives the same cases.">
                  <NumberInput key={suite} name="limit" defaultValue={Math.min(20, total)} min={1} max={total} />
                </Field>
              )}
              <Field label="Model" hint="As your model service names it."><Input name="model" defaultValue={defaultModel} required maxLength={100} /></Field>
              <Field label="Confidence threshold" hint="Below this, even reversible actions ask first. Filled in from your settings."><NumberInput name="threshold" defaultValue={defaultThreshold} min={limits.min} max={limits.max} step={0.05} /></Field>
            </Grid>
            <FormActions error={api.error}><Button type="submit" variant="primary" loading={api.busy}>Work out the cost</Button></FormActions>
          </Stack>
        </Card>
      </form>

      {runId && !run && (
        <Card>
          <Stack>
            <Spinner label="Counting cases and tokens" />
            {slow && <Alert tone="warn" title="This is taking longer than usual">The estimate is made by the worker. Check that it is running.</Alert>}
            <Row><Button onClick={change}>Back</Button></Row>
          </Stack>
        </Card>
      )}

      {run?.status === "failed" && <Alert tone="bad" title="The cost could not be worked out" actions={<Button size="sm" onClick={change}>Back</Button>}>{run.error}</Alert>}
      {run?.estimate && (
        <Card title="What this run would use" description="No model has been called yet.">
          <Stack>
            <DescriptionList items={[
              { term: "Measures", detail: suites.find((item) => item.value === run.suite)?.label },
              { term: "Model", detail: run.model },
              { term: "Cases", detail: number(run.total) },
              { term: "Model calls", detail: `about ${number(run.estimate.calls)}` },
              { term: "Tokens", detail: `about ${number(run.estimate.tokensIn)} in and ${number(run.estimate.tokensOut)} out` },
              { term: "Today's AI budget", detail: left === null ? "No limit set" : `${number(left)} of ${number(budget.limit!)} tokens left` },
            ]} />
            {left !== null && cost > left && <Alert tone="warn" title="This is more than today's budget has left">The run will pause when the budget is used up, and rules that need AI will wait until tomorrow too.</Alert>}
            <FormActions error={api.error}>
              <Button variant="primary" loading={api.busy} onClick={start}>Start the run</Button>
              <Button onClick={change} disabled={api.busy}>Change the settings</Button>
            </FormActions>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
