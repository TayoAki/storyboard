"use client";

import { Badge, Collapsible, Field, Grid, RadioGroup, Stack, TagInput } from "@/components/ui";
import { isSenderPattern, SENDER_HELP } from "@/lib/rule-schema";
import type { RuleDraft } from "./draft";
import type { SectionProps } from "./WhenSection";

const sender = (entry: string) => (isSenderPattern(entry) ? null : SENDER_HELP);
const inUse = (count: number) => (count ? <Badge tone="info">{count} in use</Badge> : undefined);

/** Exceptions and the less common conditions, folded until one is used. */
export function MoreConditions({ draft, set, error }: SectionProps) {
  const exceptions = [draft.notFrom, draft.notSubject].filter((list) => list.length).length;
  const others = [draft.cc, draft.category].filter((list) => list.length).length + (draft.mailType ? 1 : 0);
  return (
    <Stack gap={2}>
      <Collapsible title="Except when…" defaultOpen={exceptions > 0} meta={inUse(exceptions)}>
        <Stack gap={3}>
          <span className="ui-muted">Exceptions always win. An email that fits one is never handled by this rule, whatever the conditions, the AI or a learned pattern say.</span>
          <Grid min={260}>
            <Field label="Not from" optional hint="Addresses or @domains. Press Enter after each." error={error("conditions.notFrom")}>
              <TagInput value={draft.notFrom} onChange={(notFrom) => set({ notFrom }, "conditions.notFrom")} placeholder="boss@yourcompany.com" validate={sender} />
            </Field>
            <Field label="Subject does not contain" optional hint="Any one of these words or phrases is enough to skip the email." error={error("conditions.notSubject")}>
              <TagInput value={draft.notSubject} onChange={(notSubject) => set({ notSubject }, "conditions.notSubject")} placeholder="overdue" />
            </Field>
          </Grid>
        </Stack>
      </Collapsible>
      <Collapsible title="More conditions" defaultOpen={others > 0} meta={inUse(others)}>
        <Stack gap={4}>
          <Grid min={260}>
            <Field label="Copied to (Cc)" optional hint="Someone in copy. Addresses or @domains." error={error("conditions.cc")}>
              <TagInput value={draft.cc} onChange={(cc) => set({ cc }, "conditions", "conditions.cc")} placeholder="team@yourcompany.com" validate={sender} />
            </Field>
            <Field label="Sender’s category" optional hint="The name of a category you gave the sender, such as Customers." error={error("conditions.category")}>
              <TagInput value={draft.category} onChange={(category) => set({ category }, "conditions", "conditions.category")} placeholder="Customers" />
            </Field>
          </Grid>
          <RadioGroup
            label="Kind of mail"
            name="mailType"
            value={draft.mailType}
            onChange={(mailType) => set({ mailType: mailType as RuleDraft["mailType"] }, "conditions")}
            options={[
              { value: "", label: "Any kind" },
              { value: "bulk", label: "Only mailing lists and automatic mail", hint: "Judged from technical marks that list and automatic senders put on their mail." },
              { value: "personal", label: "Leave out mailing lists and automatic mail", hint: "Everything without those marks. Some automatic mail does not carry them." },
            ]}
          />
        </Stack>
      </Collapsible>
    </Stack>
  );
}
