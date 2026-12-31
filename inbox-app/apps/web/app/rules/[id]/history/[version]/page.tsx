import { getDb, getRule, getRuleVersion, listLibraryFiles, managedRule } from "@app/db";
import { notFound } from "next/navigation";
import { changeTitle, describeActor } from "@/components/rules/history";
import { ManagedNotice } from "@/components/rules/ManagedNotice";
import { RestoreVersionButton } from "@/components/rules/RestoreButtons";
import { RuleSentence } from "@/components/rules/RuleSummary";
import { ruleLines } from "@/components/rules/summary";
import { Alert, Badge, Card, DateTime, DiffView, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function RuleVersionPage({ params }: { params: Promise<{ id: string; version: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const { id, version } = await params;
  const db = getDb();
  if (!/^[1-9]\d{0,8}$/.test(version)) notFound();
  const [found, rule] = await Promise.all([getRuleVersion(db, account.id, id, Number(version)), getRule(db, account.id, id)]);
  if (!found) notFound();
  const { version: entry, previous, latest } = found;
  const managed = managedRule(account.id, id);
  const files = Object.fromEntries((await listLibraryFiles(getDb(), account.id)).map((file) => [file.id, file.name]));
  const now = rule ? ruleLines(rule, files) : null;
  const then = ruleLines(entry.rule, files);

  return (
    <>
      <PageHeader
        eyebrow={`Version ${entry.version} of ${latest}`}
        title={entry.rule.name}
        description={<>{changeTitle(entry)} · {entry.change === "existing" ? "when history began" : describeActor(entry.actor, managed)} · <DateTime value={entry.at} /></>}
        actions={<LinkButton href={`/rules/${id}/history`} icon="arrow-left">History</LinkButton>}
      />
      <Stack gap={5}>
        <Card title="What changed" description={previous ? `Compared with version ${previous.version}, the one before it.` : undefined}>
          {entry.change === "deleted" ? (
            <p style={{ margin: 0 }}>The rule was deleted. Below is how it was at that moment.</p>
          ) : entry.change === "moved" ? (
            <p style={{ margin: 0 }}>Only its place in the list changed{entry.place ? `: it became number ${entry.place}` : ""}. Every setting stayed the same.</p>
          ) : entry.change === "digest_added" || entry.change === "digest_removed" ? (
            <p style={{ margin: 0 }}>{changeTitle(entry)}. Every setting of the rule stayed the same.</p>
          ) : previous ? (
            <DiffView before={ruleLines(previous.rule, files)} after={then} beforeLabel={`Version ${previous.version}`} afterLabel={`Version ${entry.version}`} context={1} same="Every setting stayed the same." />
          ) : (
            <p style={{ margin: 0 }}>This is the first version on record, so there is nothing to compare it with.</p>
          )}
          {entry.reason && <p style={{ margin: "var(--s-3) 0 0" }}>{entry.reason}.</p>}
        </Card>

        <Card title={entry.change === "deleted" ? "The rule before it was deleted" : "The rule in this version"}>
          <Stack gap={3}>
            <Row>{entry.rule.enabled ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}{entry.place !== null && <Badge>Place {entry.place} in the list</Badge>}</Row>
            <RuleSentence rule={entry.rule} />
          </Stack>
        </Card>

        {managed ? (
          <ManagedNotice managed={managed} />
        ) : now === null ? (
          <Alert tone="warn" title="This rule was deleted" actions={<LinkButton size="sm" href="/rules/deleted">Deleted rules</LinkButton>}>Bring the rule back first. After that you can go back to any version.</Alert>
        ) : now === then ? (
          <Alert tone="good">The rule is like this now.</Alert>
        ) : (
          <Card title="Go back to this version" description="What bringing it back would change in the rule as it is now.">
            <Stack gap={4}>
              <DiffView before={now} after={then} beforeLabel="Now" afterLabel={`Version ${entry.version}`} context={0} same="Nothing would change." />
              <Row><RestoreVersionButton ruleId={id} ruleName={rule!.name} version={entry.version} on={entry.rule.enabled} /></Row>
            </Stack>
          </Card>
        )}
      </Stack>
    </>
  );
}
