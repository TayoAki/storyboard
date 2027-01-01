import { getDb, managedRule, listRules, listRuleSets, ruleStats, suggestPatterns } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AddRule } from "@/components/rules/AddRule";
import { IntroCard } from "@/components/IntroCard";
import { RulesList } from "@/components/rules/RulesList";
import { RulesNav } from "@/components/rules/RulesNav";
import { Alert, EmptyState, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import "@/components/rules/rules.css";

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
        actions={<><HelpLink article="create-a-rule" /><LinkButton href="/assistant" icon="chat">Chat</LinkButton></>}
      />
      <IntroCard id="rules" icon="zap" title="Say it once, and it is done for every email" href="/help/create-a-rule">Tell your assistant what to label, archive or answer. Every rule can be tested first and undone after.</IntroCard>
      <RulesNav current="/rules" />
      <Stack gap={4}>
        <div className="rules-bar">
          <p className="ui-muted">New email goes to the first rule here that fits it.</p>
          <Row gap={2}><LinkButton href="/lab" icon="clock">Go through past emails</LinkButton><AddRule /></Row>
        </div>
        {withSuggestions.map((rule) => (
          <Alert key={rule.id} tone="info" title={`“${rule.name}” has suggested patterns`} actions={<LinkButton size="sm" href={`/rules/${rule.id}?tab=patterns`}>Review</LinkButton>}>
            Based on what you approved, rejected and undid, this rule could handle some senders without asking the AI.
          </Alert>
        ))}
        {rules.length === 0 ? (
          <EmptyState icon="filter" title="No rules yet" description="A rule says which emails to look for and what to do with them." action={<LinkButton href="/templates" icon="list">Start from a ready-made one</LinkButton>} />
        ) : (
          <RulesList rules={rules} stats={stats} sets={setOf} managed={Object.fromEntries(rules.flatMap((rule) => { const kept = managedRule(account.id, rule.id); return kept ? [[rule.id, kept]] : []; }))} />
        )}
      </Stack>
    </>
  );
}
