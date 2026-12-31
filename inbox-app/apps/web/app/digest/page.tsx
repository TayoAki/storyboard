import { describeWeekdays } from "@app/core";
import { getDb, listDigestDefinitions, listDigests, MAX_DIGESTS, upcomingDigests, waitingDigestItems } from "@app/db";
import Link from "next/link";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { DigestSwitch, NewDigestButton } from "@/components/digest/controls";
import { ItemsByRule, RunList } from "@/components/digest/lists";
import { Alert, Card, DateTime, EmptyState, Grid, Grow, LinkButton, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DigestsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const digests = await listDigestDefinitions(db, account.id);
  const [next, runs, items] = await Promise.all([upcomingDigests(db, account.id), listDigests(db, account.id, 20), waitingDigestItems(db, account.id, digests)]);
  const homeless = items.filter((item) => item.digestIds.length === 0);
  const expected = items.filter((item) => item.digestIds.length > 0);
  const pending = runs.some((run) => run.status === "queued" || run.status === "sending");
  const create = digests.length < MAX_DIGESTS ? <NewDigestButton suggested={digests.length ? "" : "Daily digest"} /> : undefined;

  return (
    <>
      {pending && <AutoRefresh />}
      <PageHeader title="Digests" description="Emails to yourself that sum up what was handled and list what your rules saved for later reading. Built from your activity, with no AI." actions={<><HelpLink article="digests" />{digests.length ? create : undefined}</>} />
      <Stack gap={6}>
        {digests.length === 0 ? (
          <EmptyState icon="mail" title="No digests yet" description={`A digest goes only to ${account.email}, on the days and at the time you choose.`} action={create} />
        ) : (
          <Grid min={300} gap={4}>
            {digests.map((digest) => {
              const saved = expected.filter((item) => item.digestIds.includes(digest.id)).length;
              const run = next.get(digest.id);
              return (
                <Card key={digest.id} fill>
                  <Stack gap={3}>
                    <Row align="start">
                      <Grow style={{ overflowWrap: "anywhere" }}>
                        <Link href={`/digest/${digest.id}`}>
                          <strong>{digest.name}</strong>
                        </Link>
                        <div className="ui-muted">
                          {describeWeekdays(digest.weekdays)} at {digest.sendTime} ({digest.timezone.replace(/_/g, " ")})
                        </div>
                      </Grow>
                      <DigestSwitch id={digest.id} name={digest.name} enabled={digest.enabled} onlyHome={expected.filter((item) => item.digestIds.length === 1 && item.digestIds[0] === digest.id).length} />
                    </Row>
                    <div className="ui-muted">
                      {digest.ruleScope === "all" ? "All rules" : `${digest.ruleIds.length} chosen ${digest.ruleIds.length === 1 ? "rule" : "rules"}`} · {saved === 0 ? "no emails saved yet" : `${saved} saved ${saved === 1 ? "email" : "emails"}`}
                      <br />
                      {run ? <>Next: <DateTime value={run.runAt} /></> : digest.enabled ? "Not scheduled. Save it again to schedule the next one." : "Off, so nothing is scheduled"}
                    </div>
                    <Row>
                      <LinkButton size="sm" href={`/digest/${digest.id}`}>Open</LinkButton>
                      <LinkButton size="sm" icon="edit" href={`/digest/${digest.id}/edit`}>Edit</LinkButton>
                    </Row>
                  </Stack>
                </Card>
              );
            })}
          </Grid>
        )}

        {homeless.length > 0 && (
          <Section title="Saved, but no digest will list them">
            <Stack gap={3}>
              <Alert tone="warn" title={`${homeless.length} ${homeless.length === 1 ? "email has" : "emails have"} no digest to go to`}>
                A rule saved {homeless.length === 1 ? "it" : "them"} with “Add to digest”, but no digest that is on takes that rule’s emails. Turn a digest on, add the rule to one, or take the emails out here.
              </Alert>
              <Card><ItemsByRule items={homeless} canTakeOut /></Card>
            </Stack>
          </Section>
        )}
        <Section title="Saved for the next digest" description="Emails your rules sent to a digest instead of the inbox. You can take one out until its digest is sent.">
          <Card>
            {expected.length === 0 ? (
              <EmptyState compact icon="inbox" title="Nothing saved right now" description="Give a rule the action “Add to digest” to collect emails here." action={<LinkButton size="sm" href="/rules">See your rules</LinkButton>} />
            ) : (
              <ItemsByRule items={expected} canTakeOut />
            )}
          </Card>
        </Section>
        <Section title="History" description="The latest digests built, newest first, with tests.">
          {runs.length === 0 ? <Card><EmptyState compact icon="mail" title="None sent yet" description="Turn a digest on, or open one and send a test." /></Card> : <RunList runs={runs} showName />}
        </Section>
      </Stack>
    </>
  );
}
