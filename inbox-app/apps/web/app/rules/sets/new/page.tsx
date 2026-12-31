import { getDb, managedRule, listRules, listRuleSets } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { SetForm } from "@/components/rules/SetForm";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function NewRuleSetPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [rules, { sets, timezone }] = await Promise.all([listRules(db, account.id), listRuleSets(db, account.id)]);
  const setOf = (id: string) => sets.find((set) => set.rules.some((rule) => rule.id === id))?.name ?? null;
  return (
    <>
      <PageHeader eyebrow="Rule sets" title="New rule set" description="Name the group, choose its rules, and say when they work." actions={<><HelpLink article="rule-sets" /><LinkButton href="/rules/sets" icon="arrow-left">All sets</LinkButton></>} />
      <SetForm rules={rules.map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled, otherSet: setOf(rule.id), managed: managedRule(account.id, rule.id) }))} timezone={timezone} />
    </>
  );
}
