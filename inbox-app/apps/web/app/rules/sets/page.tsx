import { describeSchedule } from "@app/core";
import { getDb, listRuleSets } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { RulesNav } from "@/components/rules/RulesNav";
import { SetState } from "@/components/rules/SetState";
import { SetSwitch } from "@/components/rules/SetSwitch";
import { and } from "@/components/rules/summary";
import { Card, EmptyState, Grow, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function RuleSetsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const { sets } = await listRuleSets(getDb(), account.id);
  const create = <LinkButton href="/rules/sets/new" variant="primary" icon="plus">New set</LinkButton>;
  return (
    <>
      <PageHeader title="Rule sets" description="Group rules and turn them on or off together, such as a set for your holiday. A set can also follow a schedule." actions={<><HelpLink article="rule-sets" />{sets.length ? create : undefined}</>} />
      <RulesNav current="/rules/sets" />
      <Stack gap={3}>
        {sets.length === 0 && <EmptyState icon="calendar" title="No rule sets yet" description="Rules outside a set work whenever they are on." action={create} />}
        {sets.map((set) => (
          <Card key={set.id}>
            <Row align="start" gap={3}>
              <Grow style={{ flexBasis: 260 }}>
                <Row gap={2}>
                  <Link href={`/rules/sets/${set.id}`}><strong>{set.name}</strong></Link>
                  <SetState set={set} />
                </Row>
                <div className="ui-muted">{describeSchedule(set.schedule)}</div>
                <div className="ui-muted">{set.rules.length ? `Rules: ${and(set.rules.map((rule) => `“${rule.name}”${rule.enabled ? "" : " (off)"}`))}` : "No rules in it yet"}</div>
              </Grow>
              <Row gap={3}>
                <SetSwitch id={set.id} name={set.name} enabled={set.enabled} />
                <LinkButton size="sm" href={`/rules/sets/${set.id}`} aria-label={`Edit ${set.name}`}>Edit</LinkButton>
              </Row>
            </Row>
          </Card>
        ))}
      </Stack>
    </>
  );
}
