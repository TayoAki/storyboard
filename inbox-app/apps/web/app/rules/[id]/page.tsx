import { getDb, getRule, listRulePatterns, listRules, listRuleSets, managedRule, recentRuleDecisions, ruleStats, suggestPatterns } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ManagedBadge, ManagedNotice } from "@/components/rules/ManagedNotice";
import { PatternsPanel } from "@/components/rules/PatternsPanel";
import { RecentEmails } from "@/components/rules/RecentEmails";
import { RuleBuilder } from "@/components/rules/RuleBuilder";
import { RuleSentence } from "@/components/rules/RuleSummary";
import { RuleTabs } from "@/components/rules/RuleTabs";
import { Badge, Card, Grid, LinkButton, PageHeader, Stack, StatCard } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function RulePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const rule = await getRule(db, account.id, (await params).id);
  if (!rule) notFound();
  const [stats, decisions, patterns, suggestions, rules, { sets }] = await Promise.all([
    ruleStats(db, account.id, 7),
    recentRuleDecisions(db, account.id, rule.id, 25),
    listRulePatterns(db, account.id, rule.id),
    suggestPatterns(db, account.id, rule.id),
    listRules(db, account.id),
    listRuleSets(db, account.id),
  ]);
  const counts = stats[rule.id] ?? { matches: 0, neededApproval: 0, undoneOrRejected: 0 };
  const set = sets.find((entry) => entry.rules.some((member) => member.id === rule.id));
  const place = rules.findIndex((entry) => entry.id === rule.id) + 1;
  const managed = managedRule(account.id, rule.id);
  const sendsOnPattern = rule.trustLevel === "auto_all" && rule.actions.some((action) => action.type === "reply" || action.type === "forward");

  return (
    <>
      <PageHeader
        eyebrow="Rule"
        title={rule.name}
        description={
          <>
            {rule.enabled ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>} {rule.kind === "lead_source" && <Badge tone="info">Lead source</Badge>} {managed && <ManagedBadge />} Checked {ordinal(place)} in the list.
            {set && <> In the set <Link href={`/rules/sets/${set.id}`}>{set.name}</Link>{set.state.on ? "" : ", which is off right now"}.</>}
          </>
        }
        actions={<><LinkButton href={`/rules/${rule.id}/history`} icon="clock">History</LinkButton><LinkButton href="/rules" icon="arrow-left">All rules</LinkButton></>}
      />
      <Stack gap={5}>
        <Grid min={200}>
          <StatCard label="Emails matched" value={String(counts.matches)} hint="Last 7 days" />
          <StatCard label="Needed your approval" value={String(counts.neededApproval)} hint="Last 7 days" />
          <StatCard label="Undone or rejected" value={String(counts.undoneOrRejected)} hint="Last 7 days" />
        </Grid>
        <RuleTabs
          initial={(await searchParams).tab}
          suggestionCount={suggestions.length}
          edit={managed ? (
            <Stack gap={4}>
              <ManagedNotice managed={managed} />
              <Card title="What this rule does now"><RuleSentence rule={rule} /></Card>
            </Stack>
          ) : <RuleBuilder rule={rule} rules={rules.map(({ id, name, enabled }) => ({ id, name, enabled }))} />}
          emails={
            <Stack gap={4}>
              <Card title="What this rule does now"><RuleSentence rule={rule} /></Card>
              <RecentEmails decisions={decisions} />
            </Stack>
          }
          patterns={<PatternsPanel ruleId={rule.id} ruleName={rule.name} isLeadRule={rule.kind === "lead_source"} sendsOnPattern={sendsOnPattern} patterns={patterns} suggestions={suggestions} />}
        />
      </Stack>
    </>
  );
}

function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}
