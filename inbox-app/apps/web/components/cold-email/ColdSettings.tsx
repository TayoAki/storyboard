"use client";

import type { ColdFilter, ColdMode } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Alert, Button, Card, Divider, Grow, RadioGroup, Row, Stack, Switch, useApi, useToast } from "@/components/ui";
import { MODES } from "./text";

/** On or off, what to do with a cold email, and where the filter's rule sits. Every change is saved at once. */
export function ColdSettings({ filter }: { filter: ColdFilter }) {
  const api = useApi();
  const toast = useToast();
  const [on, setOn] = useState(filter.on);
  const [mode, setMode] = useState<ColdMode | null>(filter.exists ? filter.mode : "label");

  async function save(body: Record<string, unknown>, done: string, revert?: () => void) {
    const result = await api.run("/api/cold-email", { method: "PUT", body });
    if (result.ok) return void toast.success(done);
    revert?.();
    toast.error("Could not save", result.error);
  }

  return (
    <Card title="Settings">
      <Stack gap={4}>
        <Switch
          label="Look for cold emails"
          hint="Checks mail from people you have never dealt with. Off until you turn it on."
          checked={on}
          onChange={(event) => {
            const next = event.target.checked;
            setOn(next);
            void save({ on: next, ...(next && !filter.exists && mode ? { mode } : {}) }, next ? "The filter is on" : "The filter is off", () => setOn(!next));
          }}
        />
        {filter.exists && mode === null && <Alert tone="info" title="You changed this rule yourself">It does something other than the three choices below. Choosing one replaces what you set on the <Link href={`/rules/${filter.ruleId}`}>rule</Link>.</Alert>}
        <RadioGroup
          label="When an email is cold"
          name="cold-mode"
          value={mode ?? ""}
          options={MODES}
          onChange={(value) => {
            const before = mode;
            setMode(value as ColdMode);
            // Before the filter is first turned on there is no rule to change: the choice is sent with the switch.
            if (filter.exists) void save({ on, mode: value }, "Saved", () => setMode(before));
          }}
        />
        {filter.exists && (
          <>
            <Divider />
            <Row gap={3}>
              <Grow style={{ flexBasis: 260 }}>
                <strong>Rule {filter.place} of {filter.rules}</strong>
                <div className="ui-muted">
                  The filter is the rule <Link href={`/rules/${filter.ruleId}`}>“{filter.ruleName}”</Link>. Rules above it get each email first. <Link href="/rules">Change the order</Link>
                </div>
              </Grow>
              <Row gap={2}>
                <Button size="sm" disabled={filter.place === 1} loading={api.busy} onClick={() => save({ place: "first" }, "The filter now runs first")}>Run it first</Button>
                <Button size="sm" disabled={filter.place === filter.rules} loading={api.busy} onClick={() => save({ place: "last" }, "The filter now runs last")}>Run it last</Button>
              </Row>
            </Row>
          </>
        )}
      </Stack>
    </Card>
  );
}
