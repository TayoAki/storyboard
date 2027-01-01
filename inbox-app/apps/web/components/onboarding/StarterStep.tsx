"use client";

import { RULE_TEMPLATES, STARTER_IDS } from "@app/core";
import { useState } from "react";
import { Alert, Badge, Button, Checkbox, Icon, LinkButton, Row, Stack, useApi } from "@/components/ui";

const STARTERS = STARTER_IDS.map((id) => RULE_TEMPLATES.find((template) => template.id === id)!);

/** The one decision of the setup: which starter rules to turn on. All are ticked, so the usual answer is one press. */
export function StarterStep({ ruleNames, onReady }: { ruleNames: string[]; onReady: (runId: string | null) => void }) {
  const api = useApi();
  const have = new Set(ruleNames.map((name) => name.toLowerCase()));
  const [chosen, setChosen] = useState<string[]>([...STARTER_IDS]);
  const [cold, setCold] = useState(true);
  const missing = STARTERS.filter((template) => chosen.includes(template.id) && !have.has(template.name.toLowerCase()));
  const coldOn = have.has("cold email");
  const count = missing.length + (cold && !coldOn ? 1 : 0);

  async function start() {
    const result = await api.run<{ runId: string | null }>("/api/onboarding/start", { body: { templates: missing.map((template) => template.id), cold } });
    if (result.ok) onReady(result.data.runId);
  }

  const entry = (key: string, name: string, text: string, on: boolean, already: boolean, set: (on: boolean) => void, ai: boolean) => (
    <li key={key}>
      <Checkbox
        checked={on || already}
        disabled={already}
        onChange={(event) => set(event.target.checked)}
        label={<span><strong>{name}</strong> {already ? <Badge tone="good" icon="check">On</Badge> : ai && <Badge>AI decides</Badge>}<br /><span className="ui-muted">{text}</span></span>}
      />
    </li>
  );
  return (
    <Stack gap={4}>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: "var(--s-3)" }}>
        {STARTERS.map((template) => entry(template.id, template.name, template.does.join(" "), chosen.includes(template.id), have.has(template.name.toLowerCase()), (on) => setChosen((list) => (on ? [...list, template.id] : list.filter((id) => id !== template.id))), template.decidedBy === "ai"))}
        {entry("cold", "Cold email", "Adds the label “Cold email” to sales pitches from strangers. People you have written to, and your leads, are never judged.", cold, coldOn, setCold, true)}
      </ul>
      <Row gap={2} align="start" nowrap>
        <Icon name="shield" size={18} />
        <span>These rules label, archive, star and write drafts. You can undo all of it, and <strong>nothing is sent without your approval</strong>.</span>
      </Row>
      {api.error && <Alert tone="bad" title="The rules were not turned on">{api.error}</Alert>}
      <Row gap={3}>
        <Button variant="primary" size="lg" icon="check" loading={api.busy} onClick={start}>{count > 0 ? `Turn on ${count === 1 ? "this rule" : `these ${count} rules`}` : ruleNames.length ? "Try my rules" : "Continue without rules"}</Button>
        <LinkButton href="/templates" variant="ghost">All ready-made rules</LinkButton>
      </Row>
    </Stack>
  );
}
