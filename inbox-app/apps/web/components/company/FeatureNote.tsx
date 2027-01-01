import { FEATURE_WORDS, runsCompany, type FeatureKey } from "@app/core";
import { billingSetup, currentCompany, getDb, mailboxHas, mailboxPlan } from "@app/db";
import { Alert, LinkButton } from "@/components/ui";
import { currentSession } from "@/lib/account";

/** Above a screen whose feature the company's plan leaves out: what it does, and the way to get it. Nothing where the plan has it, or where no plans are sold. */
export async function FeatureNote({ feature }: { feature: FeatureKey }) {
  const session = await currentSession();
  if (!session?.mailbox || (await mailboxHas(getDb(), session.mailbox.id, feature))) return null;
  const db = getDb();
  const [{ plan }, company] = await Promise.all([mailboxPlan(db, session.mailbox.id, billingSetup()), currentCompany(db, session)]);
  const words = FEATURE_WORDS[feature];
  return (
    <Alert tone="info" title={`${words.label}: not in ${plan.name}`} style={{ marginBottom: "var(--s-5)" }} actions={runsCompany(company?.role) ? <LinkButton size="sm" variant="primary" href="/billing/plans">See the plans</LinkButton> : undefined}>
      {words.what} {words.stays}{!runsCompany(company?.role) && " The owner or an admin of your company can choose a plan that has it."}
    </Alert>
  );
}
