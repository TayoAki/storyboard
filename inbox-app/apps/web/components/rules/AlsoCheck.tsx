"use client";

import { Alert, Badge, Card, Checkbox, Collapsible, Stack } from "@/components/ui";
import { and } from "./summary";
import type { SectionProps } from "./WhenSection";

/** The account's rules in list order, as far as this section needs them. */
export type NeighbourRule = { id: string; name: string; enabled: boolean };

const SHOWN = 6;
const names = (rules: NeighbourRule[]) => and([...rules.slice(0, SHOWN).map((rule) => `“${rule.name}”`), ...(rules.length > SHOWN ? [`${rules.length - SHOWN} more`] : [])]);

/** "Also check the rules below", with what it means for this rule where it stands now. Folded until used. */
export function AlsoCheckSection({ draft, set, rules, ruleId }: SectionProps & { rules: NeighbourRule[]; ruleId?: string }) {
  const index = rules.findIndex((rule) => rule.id === ruleId);
  const below = index < 0 ? [] : rules.slice(index + 1).filter((rule) => rule.enabled);
  const on = draft.continueMatching;
  const now =
    index < 0
      ? "A new rule joins the bottom of the list, so there is nothing below it yet. This starts to matter when you move the rule up or add rules under it."
      : below.length === 0
        ? "No rule below this one is on, so for now this makes no difference."
        : on
          ? `An email this rule matches is also checked against ${names(below)}.`
          : `An email this rule matches never reaches ${names(below)}.`;
  const askedMore = index >= 0 && below.length > 0 && on && draft.instructions.trim() ? " Because this rule asks the AI, the AI is now asked about it even when a rule further down matches by fixed conditions." : "";
  return (
    <Card>
      <Collapsible title={<strong>When an email fits other rules too</strong>} defaultOpen={on} meta={on ? <Badge tone="info">Also checks below</Badge> : undefined}>
        <Stack gap={3}>
          <span className="ui-muted">Rules are checked from the top of the list. Normally the first one that matches handles the email alone, and the rules below it are skipped.</span>
          <Checkbox
            label="Also check the rules below"
            hint="After this rule matches, keep going. Every other rule that matches acts on the email as well, until one without this setting matches."
            checked={on}
            onChange={(event) => set({ continueMatching: event.target.checked })}
          />
          <Alert tone="info" title="What this means right now">{now}{askedMore}</Alert>
          {on && <span className="ui-muted">Two rules cannot contradict each other: an email is filed in one place and answered once, by the higher rule. Each rule’s own trust level decides about its own actions.</span>}
        </Stack>
      </Collapsible>
    </Card>
  );
}
