import { getDb, listDeletedRules } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { describeActor } from "@/components/rules/history";
import { RestoreDeletedButton } from "@/components/rules/RestoreButtons";
import { RuleSentence } from "@/components/rules/RuleSummary";
import { RulesNav } from "@/components/rules/RulesNav";
import { Card, DateTime, EmptyState, Grow, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DeletedRulesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const deleted = await listDeletedRules(getDb(), account.id);
  return (
    <>
      <PageHeader title="Deleted rules" description="A deleted rule comes back at its old place, with its learned patterns, and switched off so you can look at it first." actions={<HelpLink article="rule-history" />} />
      <RulesNav current="/rules/deleted" />
      <Stack gap={3}>
        {deleted.length === 0 && <EmptyState icon="trash" title="No deleted rules" description="Rules you delete are kept here, so you can bring them back." action={<LinkButton href="/rules">See your rules</LinkButton>} />}
        {deleted.map((entry) => (
          <Card key={entry.id}>
            <Row align="start" gap={3}>
              <Grow style={{ flexBasis: 280 }}>
                <Stack gap={2}>
                  <div>
                    <strong>{entry.rule.name}</strong>
                    <div className="ui-muted">
                      Deleted <DateTime value={entry.deletedAt} /> · {describeActor(entry.actor, entry.managed)}
                      {entry.patterns > 0 && ` · ${entry.patterns} learned ${entry.patterns === 1 ? "pattern" : "patterns"} kept`}
                    </div>
                  </div>
                  <div className="ui-muted"><RuleSentence rule={entry.rule} /></div>
                  {entry.managed && <div className="ui-muted">The app keeps this rule. It comes back from the <Link href={entry.managed.href}>{entry.managed.screen}</Link> screen when it is needed.</div>}
                </Stack>
              </Grow>
              <Row gap={2}>
                {!entry.managed && <RestoreDeletedButton ruleId={entry.id} ruleName={entry.rule.name} />}
                <LinkButton size="sm" variant="ghost" href={`/rules/${entry.id}/history`}>History</LinkButton>
              </Row>
            </Row>
          </Card>
        ))}
      </Stack>
    </>
  );
}
