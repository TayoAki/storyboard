"use client";

import type { RuleDraft } from "@app/db";
import type { ThreadScope } from "@app/core";
import { Checkbox, Collapsible, Field, Grid, MultiSelect, Select, Stack, TagInput } from "@/components/ui";
import { CategoryField } from "../rules/CategoryField";
import { answers, CALENDAR_TEXT, FILE_TEXT } from "../rules/summary";
import { joinList, senderProblem, splitList } from "./rule-draft";

/** Exceptions, the less common conditions and "also check the rules below" of a proposed rule. Open when any is in use, so nothing the assistant set is hidden. */
export function MoreSettings({ rule, onChange }: { rule: RuleDraft; onChange: (patch: Partial<RuleDraft>) => void }) {
  const { conditions } = rule;
  const standard = rule.kind === "standard";
  const used = Boolean(rule.continueMatching || (standard && (conditions.notFrom || conditions.notSubject || conditions.cc || conditions.category || conditions.mailType || conditions.calendar || conditions.attachment || (rule.threadScope ?? "until_replied") !== "until_replied")));
  const set = (key: keyof RuleDraft["conditions"], value: string) => {
    const next = { ...conditions };
    if (value) next[key] = value;
    else delete next[key];
    onChange({ conditions: next });
  };
  const tags = (key: "notFrom" | "notSubject" | "cc", label: string, hint: string, addresses = false) => (
    <Field label={label} optional hint={hint}>
      <TagInput value={splitList(conditions[key])} onChange={(items) => set(key, joinList(addresses ? items.map((item) => item.toLowerCase()) : items))} validate={addresses ? senderProblem : undefined} />
    </Field>
  );
  return (
    <Collapsible title="Exceptions and more" defaultOpen={used}>
      <Stack gap={3}>
        {standard && (
          <>
            <Grid>
              {tags("notFrom", "Never from", "Exceptions always win, over the AI too.", true)}
              {tags("notSubject", "Never with this in the subject", "Any one of these words or phrases.")}
            </Grid>
            <Grid>
              {tags("cc", "Copied to (Cc)", "Addresses or @domains.", true)}
              <CategoryField value={splitList(conditions.category)} onChange={(names) => set("category", joinList(names))} />
            </Grid>
            <Field label="Kind of mail">
              <Select
                value={conditions.mailType ?? ""}
                onChange={(event) => set("mailType", event.target.value)}
                options={[{ value: "", label: "Any kind" }, { value: "bulk", label: "Only mailing lists and automatic mail" }, { value: "personal", label: "Leave out mailing lists and automatic mail" }]}
              />
            </Field>
            <Field label="Calendar mail" optional hint="Recognised from the calendar data in the email.">
              <MultiSelect label="Calendar mail" placeholder="Not looked at" options={Object.entries(CALENDAR_TEXT).map(([value, label]) => ({ value, label }))} value={splitList(conditions.calendar)} onChange={(kinds) => set("calendar", joinList(kinds))} />
            </Field>
            <Field label="Attached file" optional hint="Not met when your mail service does not say what is attached.">
              <MultiSelect label="Attached file" placeholder="Not looked at" options={[...Object.entries(FILE_TEXT).map(([value, label]) => ({ value, label })), ...splitList(conditions.attachment).filter((entry) => entry.startsWith(".")).map((entry) => ({ value: entry, label: `${entry} files` }))]} value={splitList(conditions.attachment)} onChange={(kinds) => set("attachment", joinList(kinds))} />
            </Field>
            <Field label="Which messages in a conversation?">
              <Select
                value={rule.threadScope ?? "every"}
                onChange={(event) => onChange({ threadScope: event.target.value as ThreadScope })}
                options={[{ value: "until_replied", label: "Only until I have written in it" }, { value: "first", label: "Only the first message" }, { value: "every", label: "Every message" }]}
              />
            </Field>
            {rule.instructions?.trim() && <Checkbox label="Keep handling a conversation without asking the AI again" checked={rule.keepConversation ?? false} onChange={(event) => onChange({ keepConversation: event.target.checked })} />}
            {answers(rule) && <Checkbox label="Answer every message, not just once per conversation" checked={rule.answerEveryTime ?? true} onChange={(event) => onChange({ answerEveryTime: event.target.checked })} />}
          </>
        )}
        <Checkbox
          label="Also check the rules below"
          hint="Normally the first rule that matches handles the email alone. With this on, rules further down the list may act on it too."
          checked={rule.continueMatching ?? false}
          onChange={(event) => onChange({ continueMatching: event.target.checked })}
        />
      </Stack>
    </Collapsible>
  );
}
