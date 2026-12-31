import { fieldValues, getDb, leadOwners, leadSources, listLeadStages } from "@app/db";
import { currentUser } from "@/lib/account";
import type { LeadFormProps } from "./LeadForm";

/** What the lead form offers to choose from. */
export async function leadFormData(accountId: string, leadId = ""): Promise<Omit<LeadFormProps, "lead" | "person" | "onDone">> {
  const db = getDb();
  const [owners, sources, stages, fields, user, [last]] = await Promise.all([
    leadOwners(db, accountId), leadSources(db, accountId), listLeadStages(db, accountId), fieldValues(db, accountId, { type: "lead", id: leadId }), currentUser(),
    db.query<{ currency: string }>("select currency from leads where mail_account_id = $1 order by updated_at desc limit 1", [accountId]),
  ]);
  return { owners, sources, stages: stages.filter((stage) => stage.kind === "open").map(({ id, name }) => ({ id, name })), fields, me: user?.id ?? null, currency: last?.currency ?? "USD" };
}
