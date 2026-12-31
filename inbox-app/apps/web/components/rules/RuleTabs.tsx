"use client";

import type { ReactNode } from "react";
import { Tabs } from "@/components/ui";

const IDS = ["edit", "emails", "patterns"] as const;

/** The three parts of a rule's page. The chosen tab is kept in the address, so a link can open one directly. */
export function RuleTabs({ initial, edit, emails, patterns, suggestionCount }: { initial?: string; edit: ReactNode; emails: ReactNode; patterns: ReactNode; suggestionCount: number }) {
  return (
    <Tabs
      label="Rule"
      defaultValue={(IDS as readonly string[]).includes(initial ?? "") ? initial : "edit"}
      onChange={(id) => window.history.replaceState(null, "", id === "edit" ? window.location.pathname : `?tab=${id}`)}
      items={[
        { id: "edit", label: "Edit", content: edit },
        { id: "emails", label: "Recent emails", content: emails },
        { id: "patterns", label: suggestionCount ? `Learned patterns (${suggestionCount} suggested)` : "Learned patterns", content: patterns },
      ]}
    />
  );
}
