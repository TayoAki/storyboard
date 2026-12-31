import { describeWeekdays, digestGapDays, DIGEST_SECTION_LABEL, formatDay, localDay } from "@app/core";
import { composeDigest, getDb, getDigestDefinition, listDigests, listRules, upcomingDigests } from "@app/db";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/Buttons";
import { DeleteDigestButton, SendNowButton } from "@/components/digest/controls";
import { DigestSections } from "@/components/digest/DigestView";
import { ItemsByRule, RunList } from "@/components/digest/lists";
import { Alert, Badge, Card, CodeBlock, Collapsible, DateTime, DescriptionList, EmptyState, LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function DigestPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const definition = await getDigestDefinition(db, account.id, (await params).id);
  if (!definition) notFound();
  const [next, runs, preview, rules] = await Promise.all([upcomingDigests(db, account.id), listDigests(db, account.id, 30, definition.id), composeDigest(db, definition), listRules(db, account.id)]);
  const { digest, period, items } = preview;
  const pending = runs.some((run) => run.status === "queued" || run.status === "sending");
  const run = next.get(definition.id);
  const chosen = rules.filter((rule) => definition.ruleIds.includes(rule.id)).map((rule) => rule.name);
  const gap = digestGapDays(localDay(new Date(), definition.timezone), definition.weekdays);

  return (
    <>
      {pending && <AutoRefresh />}
      <PageHeader
        eyebrow="Digests"
        title={definition.name}
        actions={
          <>
            <Badge tone={definition.enabled ? "good" : "neutral"}>{definition.enabled ? "On" : "Off"}</Badge>
            <LinkButton href="/digest" icon="arrow-left">All digests</LinkButton>
            <LinkButton href={`/digest/${definition.id}/edit`} icon="edit" variant="primary">Edit</LinkButton>
          </>
        }
      />
      <Stack gap={6}>
        <Card title="Settings" footer={<><SendNowButton id={definition.id} recipient={account.email} pending={pending} /> <DeleteDigestButton id={definition.id} name={definition.name} /></>}>
          <DescriptionList
            items={[
              { term: "Goes to", detail: <>{account.email} <span className="ui-muted">Always your own address.</span></> },
              { term: "When", detail: `${describeWeekdays(definition.weekdays)} at ${definition.sendTime} ${definition.timezone.replace(/_/g, " ")} time. At most one a day.` },
              { term: "Next one", detail: run ? <><DateTime value={run.runAt} /> <span className="ui-muted">for {formatDay(run.day)}</span></> : definition.enabled ? "Not scheduled. Save the settings again to schedule it." : "None: it is off" },
              { term: "Rules", detail: definition.ruleScope === "all" ? "All rules" : chosen.length ? chosen.join(", ") : "None left. The rules it reported on were deleted; edit it to choose others." },
              { term: "Contains", detail: definition.sections.map((section) => DIGEST_SECTION_LABEL[section]).join(", ") },
              { term: "On quiet days", detail: definition.sendWhenEmpty ? "Sent anyway" : "Skipped, and noted in the history" },
            ]}
          />
        </Card>

        {definition.sections.includes("items") && (
          <Section title="Saved for the next one" description="You can take an email out until the digest is sent.">
            <Card>{items.length === 0 ? <EmptyState compact icon="inbox" title="Nothing saved right now" description="Emails appear here when a rule uses “Add to digest”." /> : <ItemsByRule items={items} canTakeOut />}</Card>
          </Section>
        )}

        <Section title="Preview" description={`What it would say if it were sent right now. “Send one now” emails you this as a test: it does not replace the next digest, and saved emails stay for the real one.`}>
          <Card>
            <Stack gap={4}>
              <div>
                <div className="ui-muted">Subject</div>
                <strong style={{ overflowWrap: "anywhere" }}>{digest.subject}</strong>
                <div className="ui-muted">
                  Covers <DateTime value={period.start} /> to <DateTime value={period.end} />{runs.some((entry) => entry.kind === "daily") ? "" : ` (the first one covers ${gap === 1 ? "a day" : `${gap} days`})`}. {digest.totals.processed} email{digest.totals.processed === 1 ? "" : "s"} looked at.
                </div>
              </div>
              {digest.empty && (
                <Alert tone="info" title="Nothing to report so far">
                  {definition.sendWhenEmpty ? "It would still be sent, because you asked for it even when empty." : "If it stays this way, no email is sent and the day is noted as skipped."}
                </Alert>
              )}
              <DigestSections sections={digest.sections} />
              <Collapsible title="Show the email as plain text">
                <CodeBlock>{digest.text}</CodeBlock>
              </Collapsible>
            </Stack>
          </Card>
        </Section>

        <Section title="History" description="Every time it was built, newest first.">
          {runs.length === 0 ? <Card><EmptyState compact icon="mail" title="Not sent yet" description="Turn it on, or send one now to see what it looks like." /></Card> : <RunList runs={runs} />}
        </Section>
      </Stack>
    </>
  );
}
