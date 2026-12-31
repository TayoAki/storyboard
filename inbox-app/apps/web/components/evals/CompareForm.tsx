"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Field, FormActions, Grid, Select, Stack } from "@/components/ui";

type Choice = { id: string; suite: string; label: string };

/** Pick two runs of the same suite. The second list offers only runs that can be compared with the first. */
export function CompareForm({ runs, a, b }: { runs: Choice[]; a: string; b: string }) {
  const router = useRouter();
  const [first, setFirst] = useState(a);
  const [second, setSecond] = useState(b);
  const suite = runs.find((run) => run.id === first)?.suite;
  const others = runs.filter((run) => run.suite === suite && run.id !== first);
  const chosen = others.some((run) => run.id === second) ? second : "";
  return (
    <Card>
      <form onSubmit={(event) => { event.preventDefault(); if (first && chosen) router.push(`/evals/compare?a=${first}&b=${chosen}`); }}>
        <Stack>
          <Grid min={260}>
            <Field label="Before"><Select value={first} onChange={(event) => setFirst(event.target.value)} placeholder="Choose a run" options={runs.map((run) => ({ value: run.id, label: run.label }))} /></Field>
            <Field label="After"><Select value={chosen} onChange={(event) => setSecond(event.target.value)} placeholder="Choose a run" options={others.map((run) => ({ value: run.id, label: run.label }))} disabled={!first} /></Field>
          </Grid>
          {first && others.length === 0 && <Alert tone="info">There is no other run that measured the same thing. Start one to compare.</Alert>}
          <FormActions><Button type="submit" variant="primary" disabled={!first || !chosen}>Compare</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}
