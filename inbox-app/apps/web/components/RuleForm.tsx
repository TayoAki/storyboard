"use client";

import { RuleBuilder } from "./rules/RuleBuilder";
import type { SavedRule } from "./rules/draft";

/**
 * The rule form, for creating a rule (no props) or editing one (`rule`).
 * The work is in components/rules/: RuleBuilder holds the state, one file per
 * section, and lib/rule-schema.ts holds the checks shared with the API.
 */
export function RuleForm({ rule }: { rule?: SavedRule & { id: string } }) {
  return <RuleBuilder rule={rule} />;
}
