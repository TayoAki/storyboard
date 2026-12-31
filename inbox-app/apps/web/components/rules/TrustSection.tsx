"use client";

import { Badge, Card, Grid, Radio, Stack } from "@/components/ui";
import type { RuleDraft } from "./draft";
import type { RuleLike } from "./summary";
import { delayNote, explainTrust } from "./trust";

function List({ title, items, empty, tone }: { title: string; items: string[]; empty: string; tone: "good" | "warn" }) {
  return (
    <div>
      <Badge tone={tone} icon={tone === "good" ? "zap" : "clock"}>{title}</Badge>
      {items.length === 0 ? (
        <p className="ui-muted" style={{ margin: "var(--s-2) 0 0" }}>{empty}</p>
      ) : (
        <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-5)" }}>
          {items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      )}
    </div>
  );
}

/** The three trust levels, each spelled out for this rule's own actions. */
export function TrustSection({ step, rule, value, onChange }: { step: number; rule: RuleLike; value: RuleDraft["trustLevel"]; onChange: (level: RuleDraft["trustLevel"]) => void }) {
  const waiting = delayNote(rule);
  return (
    <Card title={`${step}. How much to trust it`} description="Decide what this rule may do without you. You can change this at any time.">
      <Stack gap={3} role="radiogroup" aria-label="Trust level">
        {explainTrust(rule).map((level) => {
          const chosen = level.level === value;
          return (
            <Card key={level.level} tone={chosen ? "good" : undefined}>
              <Stack gap={3}>
                <Radio name="trustLevel" value={level.level} checked={chosen} onChange={() => onChange(level.level)} label={<strong>{level.title}</strong>} hint={level.blurb} />
                <Grid min={240}>
                  <List title="Runs on its own" items={level.runs} tone="good" empty="Nothing." />
                  <List title="Waits for your approval" items={level.waits} tone="warn" empty="Nothing. This rule has no action that needs approval at this level." />
                </Grid>
              </Stack>
            </Card>
          );
        })}
        <p className="ui-muted" style={{ margin: 0 }}>
          Labels, read and star marks, filing and drafts can be undone from the activity list. An email that was sent cannot, which is why sending is held back.
        </p>
        {waiting && <p className="ui-muted" style={{ margin: 0 }}>{waiting}</p>}
      </Stack>
    </Card>
  );
}
