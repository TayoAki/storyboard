import { getDb, managedRule, listRules, listRuleSets } from "@app/db";
import { notFound } from "next/navigation";
import { SetForm } from "@/components/rules/SetForm";
import { SetState } from "@/components/rules/SetState";
import { LinkButton, PageHeader, Row } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function RuleSetPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const { id } = await params;
  const [rules, { sets, timezone }] = await Promise.all([listRules(db, account.id), listRuleSets(db, account.id)]);
  const set = sets.find((entry) => entry.id === id);
  if (!set) notFound();
  const otherSet = (ruleId: string) => sets.find((entry) => entry.id !== id && entry.rules.some((rule) => rule.id === ruleId))?.name ?? null;
  return (
    <>
      <PageHeader eyebrow="Rule set" title={set.name} description={<Row as="span" gap={2}><SetState set={set} /></Row>} actions={<LinkButton href="/rules/sets" icon="arrow-left">All sets</LinkButton>} />
      <SetForm
        set={{ id: set.id, name: set.name, enabled: set.enabled, schedule: set.schedule, ruleIds: set.rules.map((rule) => rule.id) }}
        rules={rules.map((rule) => ({ id: rule.id, name: rule.name, enabled: rule.enabled, otherSet: otherSet(rule.id), managed: managedRule(account.id, rule.id) }))}
        timezone={timezone}
      />
    </>
  );
}
