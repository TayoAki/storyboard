import { getDb, getRule, listRulePatterns, recentRuleDecisions, ruleStats, suggestPatterns } from "@app/db";
import { notFound } from "next/navigation";
import { RuleForm } from "@/components/RuleForm";
import { PatternsPanel } from "@/components/rules/PatternsPanel";
import { RecentEmails } from "@/components/rules/RecentEmails";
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
  const [stats, decisions, patterns, suggestions] = await Promise.all([
    ruleStats(db, account.id, 7),
    recentRuleDecisions(db, account.id, rule.id, 25),
    listRulePatterns(db, account.id, rule.id),
    suggestPatterns(db, account.id, rule.id),
  ]);
  const counts = stats[rule.id] ?? { matches: 0, neededApproval: 0, undoneOrRejected: 0 };
  const sendsOnPattern = rule.trustLevel === "auto_all" && rule.actions.some((action) => action.type === "reply" || action.type === "forward");

  return (
    <>
      <PageHeader
        eyebrow="Rule"
        title={rule.name}
        description={
          <>
            {rule.enabled ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>} {rule.kind === "lead_source" && <Badge tone="info">Lead source</Badge>} Checked {ordinal(rule.position + 1)} in the list.
          </>
        }
        actions={<LinkButton href="/rules" icon="arrow-left">All rules</LinkButton>}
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
          edit={<RuleForm rule={rule} />}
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
