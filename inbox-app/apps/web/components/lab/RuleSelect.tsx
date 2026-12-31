"use client";

import { Field, Select } from "@/components/ui";
import type { RuleOption } from "./types";

/** "All rules" or one rule. A rule that is off can be picked: the dry run treats it as on. */
export function RuleSelect({ rules, value, onChange }: { rules: RuleOption[]; value: string; onChange: (ruleId: string) => void }) {
  const chosen = rules.find((rule) => rule.id === value);
  return (
    <Field
      label="Rules to test"
      hint={
        !chosen
          ? "Your rules as they are now, checked top to bottom."
          : chosen.enabled
            ? "This rule alone. Your other rules are ignored, so it may catch an email another rule would take first."
            : "This rule is off. The dry run treats it as on, alone, and leaves it off."
      }
    >
      <Select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        options={[{ value: "", label: "All rules that are on" }, ...rules.map((rule) => ({ value: rule.id, label: `Only “${rule.name}”${rule.enabled ? "" : " (off)"}` }))]}
      />
    </Field>
  );
}
