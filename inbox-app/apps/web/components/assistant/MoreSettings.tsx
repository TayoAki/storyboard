"use client";

import type { RuleDraft } from "@app/db";
import { Checkbox, Collapsible, Field, Grid, Select, Stack, TagInput } from "@/components/ui";
import { CategoryField } from "../rules/CategoryField";
import { joinList, senderProblem, splitList } from "./rule-draft";

/** Exceptions, the less common conditions and "also check the rules below" of a proposed rule. Open when any is in use, so nothing the assistant set is hidden. */
export function MoreSettings({ rule, onChange }: { rule: RuleDraft; onChange: (patch: Partial<RuleDraft>) => void }) {
  const { conditions } = rule;
  const standard = rule.kind === "standard";
  const used = Boolean(rule.continueMatching || (standard && (conditions.notFrom || conditions.notSubject || conditions.cc || conditions.category || conditions.mailType)));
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
