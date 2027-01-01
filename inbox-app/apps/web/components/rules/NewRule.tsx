"use client";

import { useState, type ReactNode } from "react";
import { DESCRIBE_START, DescribeRule, type DescribeState } from "@/components/assistant/DescribeRule";
import { Tabs } from "@/components/ui";

/** Two ways to make a rule: in your own words, which is where it opens, or field by field. */
export function NewRule({ initial, form, draft }: { initial: "words" | "form"; form: ReactNode; /** A description that is being worked on already. */ draft?: { id: string; text: string } | null }) {
  // Held here so a draft in progress survives a look at the form.
  const [describe, setDescribe] = useState<DescribeState>(draft ? { text: draft.text, step: "working", draftId: draft.id } : DESCRIBE_START);
  return (
    <Tabs
      label="How to make the rule"
      defaultValue={initial}
      onChange={(id) => window.history.replaceState(null, "", id === "form" ? "/rules/new?by=form" : "/rules/new")}
      items={[
        { id: "words", label: "In your own words", content: <DescribeRule state={describe} onChange={setDescribe} /> },
        { id: "form", label: "Field by field", content: form },
      ]}
    />
  );
}
