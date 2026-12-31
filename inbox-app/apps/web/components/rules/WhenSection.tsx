"use client";

import { Alert, Card, Field, Grid, RadioGroup, Stack, TagInput, Textarea } from "@/components/ui";
import { isSenderPattern, SENDER_HELP } from "@/lib/rule-schema";
import type { RuleDraft } from "./draft";
import { MoreConditions } from "./MoreConditions";

export type SectionProps = {
  draft: RuleDraft;
  /** Change fields; the keys name the error slots the change touches. */
  set: (patch: Partial<RuleDraft>, ...touched: string[]) => void;
  /** The error for a field key, once the user has touched it or tried to save. */
  error: (key: string) => string | undefined;
};

const sender = (entry: string) => (isSenderPattern(entry) ? null : SENDER_HELP);

/** Which emails a standard rule is for: fixed conditions, an AI description, or both. */
export function WhenSection({ draft, set, error }: SectionProps) {
  const fixed = [draft.from, draft.to, draft.subject, draft.body, draft.cc, draft.category].filter((list) => list.length > 0).length + (draft.mailType ? 1 : 0) + (draft.calendar.length ? 1 : 0) + (draft.attachment.length ? 1 : 0);
  const ai = draft.instructions.trim().length > 0;
  return (
    <Card title="1. When" description="Which emails is this rule for? Fixed conditions are checked first and cost nothing. The AI is only asked when they cannot decide.">
      <Stack gap={4}>
        {error("conditions") && <Alert tone="bad">{error("conditions")}</Alert>}
        <Grid min={260}>
          <Field label="From" optional hint="Addresses or @domains. Press Enter after each." error={error("conditions.from")}>
            <TagInput value={draft.from} onChange={(from) => set({ from }, "conditions", "conditions.from")} placeholder="@stripe.com" validate={sender} />
          </Field>
          <Field label="Sent to" optional hint="Useful when you have more than one address." error={error("conditions.to")}>
            <TagInput value={draft.to} onChange={(to) => set({ to }, "conditions", "conditions.to")} placeholder="billing@yourcompany.com" validate={sender} />
          </Field>
          <Field label="Subject contains" optional hint="Any one of these words or phrases. Capitals do not matter." error={error("conditions.subject")}>
            <TagInput value={draft.subject} onChange={(subject) => set({ subject }, "conditions", "conditions.subject")} placeholder="receipt" />
          </Field>
          <Field label="Text contains" optional hint="Any one of these, anywhere in the email." error={error("conditions.body")}>
            <TagInput value={draft.body} onChange={(body) => set({ body }, "conditions", "conditions.body")} placeholder="unsubscribe" />
          </Field>
        </Grid>
        <Field
          label="Describe the emails for the AI"
          optional
          hint="Plain English, for emails you cannot pin down with fixed conditions. Leave empty to never ask the AI."
          error={error("instructions")}
        >
          <Textarea
            rows={3}
            value={draft.instructions}
            onChange={(event) => set({ instructions: event.target.value }, "conditions", "instructions")}
            placeholder="Newsletters and marketing emails I did not ask for"
          />
        </Field>
        <MoreConditions draft={draft} set={set} error={error} />
        {(fixed > 1 || (fixed > 0 && ai)) && (
          <RadioGroup
            label="How should these combine?"
            name="matchMode"
            value={draft.matchMode}
            onChange={(matchMode) => set({ matchMode: matchMode as RuleDraft["matchMode"] })}
            options={[
              {
                value: "all",
                label: ai ? "Every fixed condition must be true, and the AI must agree" : "Every condition must be true",
                hint: ai ? "The fixed conditions narrow things down first; the AI has the final say on what passes them." : undefined,
              },
              {
                value: "any",
                label: ai ? "One fixed condition is enough, or the AI says it fits" : "One condition is enough",
                hint: ai ? "A fixed condition matches straight away; every other email is shown to the AI." : undefined,
              },
            ]}
          />
        )}
      </Stack>
    </Card>
  );
}
