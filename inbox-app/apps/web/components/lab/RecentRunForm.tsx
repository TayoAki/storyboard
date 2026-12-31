"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Field, FormActions, Grid, NumberInput, Stack, useApi, useToast } from "@/components/ui";
import { RuleSelect } from "./RuleSelect";
import type { RuleOption } from "./types";

const MIN = 10;
const MAX = 200;

/** Start a dry run over the most recent emails in the mailbox. */
export function RecentRunForm({ rules, sandbox }: { rules: RuleOption[]; sandbox: boolean }) {
  const router = useRouter();
  const api = useApi();
  const samples = useApi();
  const toast = useToast();
  const [limit, setLimit] = useState("50");
  const [ruleId, setRuleId] = useState("");

  const count = Number(limit);
  const limitError = Number.isInteger(count) && count >= MIN && count <= MAX ? undefined : `Enter a whole number from ${MIN} to ${MAX}.`;

  async function start() {
    if (limitError) return;
    const result = await api.run<{ id: string }>("/api/lab/runs", { body: { kind: "recent", limit: count, ruleId: ruleId || null }, refresh: false });
    if (result.ok) router.push(`/lab/runs/${result.data.id}`);
  }

  async function addExamples() {
    const result = await samples.run<{ added: number }>("/api/lab/sandbox-mail");
    if (result.ok) toast.success(`Added ${result.data.added} example emails`, "They are in the sandbox mailbox and have not been handled by any rule.");
    else toast.error("Could not add example emails", result.error);
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <Stack gap={4}>
        <span className="ui-muted">Checks your most recent emails against your rules and shows what would happen. Nothing in the mailbox changes.</span>
        {rules.length === 0 && <Alert tone="warn" title="You have no rules yet">A dry run needs at least one rule. Create one in Rules first.</Alert>}
        <Grid min={260}>
          <Field label="How many recent emails" hint={`From ${MIN} to ${MAX}, newest first.`} error={limitError}>
            <NumberInput min={MIN} max={MAX} step={10} value={limit} onChange={(event) => setLimit(event.target.value)} />
          </Field>
          <RuleSelect rules={rules} value={ruleId} onChange={setRuleId} />
        </Grid>
        <FormActions error={api.error}>
          <Button type="submit" variant="primary" icon="eye" loading={api.busy} disabled={rules.length === 0}>
            Start dry run
          </Button>
          {sandbox && (
            <Button icon="plus" loading={samples.busy} onClick={addExamples}>
              Add example older emails
            </Button>
          )}
        </FormActions>
        {sandbox && <span className="ui-muted">This is a sandbox mailbox. Example older emails arrive unhandled, as if they came in before your rules existed.</span>}
      </Stack>
    </form>
  );
}
