import { getDb, listRules, quietHoursFor } from "@app/db";

/** What the sequence editor needs to know: the user's lead rules, and their quiet hours in words. */
export async function sequenceFormData(accountId: string): Promise<{ rules: { id: string; name: string; canSend: boolean }[]; quiet: string | null }> {
  const db = getDb();
  const [rules, { quiet }] = await Promise.all([listRules(db, accountId), quietHoursFor(db, accountId)]);
  return { rules: rules.filter((rule) => rule.kind === "lead_source").map((rule) => ({ id: rule.id, name: rule.name, canSend: rule.enabled && rule.trustLevel === "auto_all" })), quiet: quiet.on ? `${quiet.start} to ${quiet.end}` : null };
}
