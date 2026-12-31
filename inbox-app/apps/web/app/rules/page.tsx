import { getDb, managedRule, listRules, listRuleSets, ruleStats, suggestPatterns } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { RulesList } from "@/components/rules/RulesList";
import { RulesNav } from "@/components/rules/RulesNav";
import { Alert, EmptyState, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function RulesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [rules, stats, suggestions, { sets }] = await Promise.all([listRules(db, account.id), ruleStats(db, account.id, 7), suggestPatterns(db, account.id), listRuleSets(db, account.id)]);
  const setOf = Object.fromEntries(sets.flatMap((set) => set.rules.map((rule) => [rule.id, { id: set.id, name: set.name, on: set.state.on }])));
  const withSuggestions = rules.filter((rule) => suggestions.some((suggestion) => suggestion.ruleId === rule.id));

  return (
    <>
      <PageHeader
        title="Rules"
        description="Each email goes to the first rule in this list that matches it, unless that rule also lets the ones below it act. So order matters: use the arrows to move a rule up or down."
        actions={<><HelpLink article="create-a-rule" /><LinkButton href="/rules/new" variant="primary" icon="plus">New rule</LinkButton></>}
      />
      <RulesNav current="/rules" />
      <Stack gap={4}>
        {withSuggestions.map((rule) => (
          <Alert key={rule.id} tone="info" title={`“${rule.name}” has suggested patterns`} actions={<LinkButton size="sm" href={`/rules/${rule.id}?tab=patterns`}>Review</LinkButton>}>
            Based on what you approved, rejected and undid, this rule could handle some senders without asking the AI.
          </Alert>
        ))}
        {rules.length === 0 ? (
          <EmptyState icon="filter" title="No rules yet" description="A rule says which emails to look for and what to do with them." action={<LinkButton href="/rules/new" variant="primary" icon="plus">Create your first rule</LinkButton>} />
        ) : (
          <RulesList rules={rules} stats={stats} sets={setOf} managed={Object.fromEntries(rules.flatMap((rule) => { const kept = managedRule(account.id, rule.id); return kept ? [[rule.id, kept]] : []; }))} />
        )}
      </Stack>
    </>
  );
}
