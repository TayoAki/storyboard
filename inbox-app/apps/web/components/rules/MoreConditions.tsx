"use client";

import { FILE_KINDS } from "@app/core";
import { Badge, Checkbox, Collapsible, Field, Grid, MultiSelect, RadioGroup, Row, Stack, TagInput } from "@/components/ui";
import { FILE_HELP, isFileCondition, isSenderPattern, SENDER_HELP } from "@/lib/rule-schema";
import { FILE_TEXT } from "./summary";
import { CategoryField } from "./CategoryField";
import type { RuleDraft } from "./draft";
import type { SectionProps } from "./WhenSection";

const sender = (entry: string) => (isSenderPattern(entry) ? null : SENDER_HELP);
const FILES = [{ value: "any", label: "Any file" }, ...FILE_KINDS.map((kind) => ({ value: kind, label: FILE_TEXT[kind]!.replace(/^an? /, "").replace(/^./, (letter) => letter.toUpperCase()) }))];
const CALENDAR = [
  { value: "invite", label: "Invitations" },
  { value: "update", label: "Changes to a meeting" },
  { value: "cancellation", label: "Cancellations" },
  { value: "reply", label: "Replies to an invitation" },
];
const inUse = (count: number) => (count ? <Badge tone="info">{count} in use</Badge> : undefined);

/** Exceptions and the less common conditions, folded until one is used. */
export function MoreConditions({ draft, set, error }: SectionProps) {
  const exceptions = [draft.notFrom, draft.notSubject].filter((list) => list.length).length;
  const others = [draft.cc, draft.category].filter((list) => list.length).length + (draft.mailType ? 1 : 0) + (draft.calendar.length ? 1 : 0) + (draft.attachment.length ? 1 : 0);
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
            <CategoryField value={draft.category} onChange={(category) => set({ category }, "conditions", "conditions.category")} error={error("conditions.category")} />
            <Field label="Attached file" optional hint="An email with any one of these. When your mail service does not say what is attached, this does not count as met." error={error("conditions.attachment")}>
              <MultiSelect label="Attached file" options={FILES} value={draft.attachment.filter((entry) => !entry.startsWith("."))} placeholder="Not looked at" onChange={(kinds) => set({ attachment: kinds.includes("any") && !draft.attachment.includes("any") ? ["any"] : [...kinds.filter((kind) => kind !== "any" || kinds.length === 1), ...draft.attachment.filter((entry) => entry.startsWith("."))] }, "conditions", "conditions.attachment")} />
            </Field>
            {!draft.attachment.includes("any") && (
              <Field label="Attached file by extension" optional hint="For files that are none of the kinds, such as .dwg.">
                <TagInput value={draft.attachment.filter((entry) => entry.startsWith("."))} placeholder=".dwg" validate={(entry) => (entry.startsWith(".") && isFileCondition(entry) ? null : FILE_HELP)} onChange={(extensions) => set({ attachment: [...draft.attachment.filter((entry) => !entry.startsWith(".")), ...extensions.map((entry) => entry.toLowerCase())] }, "conditions", "conditions.attachment")} />
              </Field>
            )}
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
          <Stack gap={2} role="group" aria-label="Calendar mail">
            <strong>Calendar mail</strong>
            <span className="ui-muted">Recognised from the calendar data in the email, never from its words. Tick one or more.</span>
            <Row gap={4}>
              {CALENDAR.map((kind) => (
                <Checkbox
                  key={kind.value}
                  label={kind.label}
                  checked={draft.calendar.includes(kind.value) || draft.calendar.includes("any")}
                  disabled={draft.calendar.includes("any")}
                  onChange={(event) => set({ calendar: CALENDAR.map((entry) => entry.value).filter((value) => (value === kind.value ? event.target.checked : draft.calendar.includes(value))) }, "conditions", "conditions.calendar")}
                />
              ))}
              <Checkbox label="Any calendar mail, reminders included" checked={draft.calendar.includes("any")} onChange={(event) => set({ calendar: event.target.checked ? ["any"] : [] }, "conditions", "conditions.calendar")} />
            </Row>
          </Stack>
        </Stack>
      </Collapsible>
    </Stack>
  );
}
