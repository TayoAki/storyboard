import { getDb, getRule, managedRule, listRuleVersions } from "@app/db";
import { notFound } from "next/navigation";
import { HelpLink } from "@/components/help/HelpLink";
import { CHANGE_LOOK, changedSettings, changeTitle, describeActor } from "@/components/rules/history";
import { Alert, Badge, Card, DateTime, LinkButton, PageHeader, Row, Stack, Timeline, TimelineItem } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAGE = 30;

export default async function RuleHistoryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ before?: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const { id } = await params;
  const db = getDb();
  const cursor = Number((await searchParams).before);
  const before = Number.isInteger(cursor) && cursor > 0 && cursor < 1e9 ? cursor : undefined;
  // One more than shown: the entry after the last one is what that one is compared with, and says whether there is another page.
  const [rule, versions] = await Promise.all([getRule(db, account.id, id), listRuleVersions(db, account.id, id, { limit: PAGE + 1, before })]);
  if (!versions.length) notFound();
  const managed = managedRule(account.id, id);
  const shown = versions.slice(0, PAGE);

  return (
    <>
      <PageHeader
        eyebrow="Rule history"
        title={rule?.name ?? versions[0]!.rule.name}
        description="Every change to this rule, newest first: who made it, and what it did."
        actions={<><HelpLink article="rule-history" />{rule ? <LinkButton href={`/rules/${id}`} icon="arrow-left">Back to the rule</LinkButton> : <LinkButton href="/rules/deleted" icon="arrow-left">Deleted rules</LinkButton>}</>}
      />
      <Stack gap={4}>
        {!rule && <Alert tone="warn" title="This rule was deleted" actions={<LinkButton size="sm" href="/rules/deleted">Deleted rules</LinkButton>}>You can bring it back from the deleted rules.</Alert>}
        <Card>
          <Timeline>
            {shown.map((entry, index) => {
              const previous = versions[index + 1];
              const changed = previous && (entry.change === "edited" || entry.change === "restored") ? changedSettings(previous.rule, entry.rule) : [];
              const look = CHANGE_LOOK[entry.change];
              return (
                <TimelineItem
                  key={entry.version}
                  title={changeTitle(entry)}
                  icon={look.icon}
                  tone={look.tone}
                  time={<DateTime value={entry.at} />}
                  actions={<LinkButton size="sm" href={`/rules/${id}/history/${entry.version}`} aria-label={`View version ${entry.version}`}>View</LinkButton>}
                >
                  <Row gap={2}>
                    <Badge>Version {entry.version}</Badge>
                    {entry.change === "existing" ? <span>The rule as it was when the app began to keep history.</span> : <span>{describeActor(entry.actor, managed)}</span>}
                  </Row>
                  {entry.reason && <div>{entry.reason}</div>}
                  {changed.length > 0 && <div>Changed: {changed.join(", ")}</div>}
                </TimelineItem>
              );
            })}
          </Timeline>
        </Card>
        <Row justify="between">
          {before ? <LinkButton href={`/rules/${id}/history`} size="sm" icon="arrow-left">Newest</LinkButton> : <span />}
          {versions.length > PAGE && <LinkButton href={`/rules/${id}/history?before=${shown.at(-1)!.version}`} size="sm" iconEnd="arrow-right">Older changes</LinkButton>}
        </Row>
      </Stack>
    </>
  );
}
