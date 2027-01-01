import { randomUUID } from "node:crypto";
import { buildTemplateRule, RULE_TEMPLATES, STARTER_IDS } from "@app/core";
import { getColdFilter, setColdFilter } from "./cold-email";
import { listRules, upsertRule, type Db } from "./index";
import { createLabRun } from "./lab";
import { saveMailTab } from "./mail-tabs";
import { saveOnboarding } from "./onboarding";

/** The newest emails a new mailbox's rules are tried on. */
export const STARTER_RUN_EMAILS = 50;

/** An inbox tab for what a starter rule labels. They look in all mail, because most of these rules archive. */
const TABS: Record<string, { name: string; label: string }> = {
  "customer-questions": { name: "Needs reply", label: "Needs reply" },
  newsletters: { name: "Newsletters", label: "Newsletter" },
  receipts: { name: "Receipts", label: "Receipts" },
};

/**
 * Setup in one press: the chosen starter rules, a tab for what they collect,
 * the cold-email filter, and a dry run over the newest mail. Doing it again
 * adds only what is missing. A rule with something to fill in is left out.
 */
export async function setUpStarters(db: Db, accountId: string, choice: { templates: string[]; cold: boolean }): Promise<{ added: string[]; runId: string | null }> {
  const added: string[] = [];
  const have = new Set((await listRules(db, accountId)).map((rule) => rule.name.toLowerCase()));
  // The first match wins, so the order matters: a security alert can carry an "unsubscribe" line, and must not count as a newsletter.
  const ordered = [...new Set([...STARTER_IDS, ...RULE_TEMPLATES.map((entry) => entry.id)])].map((id) => RULE_TEMPLATES.find((entry) => entry.id === id)!);
  for (const template of ordered.filter((entry) => choice.templates.includes(entry.id) && !have.has(entry.name.toLowerCase()))) {
    const built = buildTemplateRule(template, {});
    if (!built.ok) continue;
    await upsertRule(db, accountId, { ...built.rule, id: `rule_${randomUUID()}`, enabled: true });
    added.push(template.name);
  }
  // A second press finds the tab there already, and a mailbox can be at its limit of tabs: neither stops the setup.
  for (const id of ["customer-questions", "newsletters", "receipts"]) if (choice.templates.includes(id)) await saveMailTab(db, accountId, { name: TABS[id]!.name, search: { view: "all", label: TABS[id]!.label } });
  if (choice.cold && !(await getColdFilter(db, accountId)).on) {
    await setColdFilter(db, accountId, { on: true });
    added.push("Cold email");
  }
  const run = await createLabRun(db, accountId, { kind: "recent", limit: STARTER_RUN_EMAILS });
  await saveOnboarding(db, accountId, { step: "sample" });
  return { added, runId: "id" in run ? run.id : null };
}
