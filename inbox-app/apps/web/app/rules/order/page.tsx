import type { OverlapFinding, Rule } from "@app/core";
import { getDb, managedRule, QUIET_DAYS, QUIET_MIN_EMAILS, ruleOrderReport } from "@app/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { HelpLink } from "@/components/help/HelpLink";
import { ManagedBadge } from "@/components/rules/ManagedNotice";
import { MoveAboveButton } from "@/components/rules/MoveRule";
import { RulesNav } from "@/components/rules/RulesNav";
import { and } from "@/components/rules/summary";
import { Alert, Badge, Card, DateTime, EmptyState, Grow, LinkButton, PageHeader, Row, Section, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const PAIRS = 20;
const emails = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`;

export default async function RuleOrderPage() {
  const account = await currentAccount();
  if (!account) return null;
  const report = await ruleOrderReport(getDb(), account.id);
  const rules = report.rules.map((entry) => entry.rule);
  const order = rules.map((rule) => rule.id);
  const byId = new Map(rules.map((rule) => [rule.id, rule]));
  const name = (id: string) => `“${byId.get(id)?.name ?? "a deleted rule"}”`;
  const link = (id: string) => <><Link href={`/rules/${id}`}>{name(id)}</Link>{managedRule(account.id, id) && <> <ManagedBadge /></>}</>;
  /** Where a rule is changed: its own screen when the app keeps it. */
  const edit = (id: string): Edit => {
    const kept = managedRule(account.id, id);
    return kept ? { href: kept.href, label: `Open ${kept.screen}` } : { href: `/rules/${id}`, label: `Edit ${name(id)}` };
  };
  const pairs = report.shared.slice(0, PAIRS);

  return (
    <>
      <PageHeader title="Order and overlap" description="Rules that get in each other’s way, repeat each other, or do nothing. Worked out from your rules and the emails already handled; nothing is changed until you press a button." actions={<HelpLink article="rule-order" />} />
      <RulesNav current="/rules/order" />
      {rules.length === 0 ? (
        <EmptyState icon="filter" title="No rules yet" description="There is nothing to compare." action={<LinkButton href="/rules/new" variant="primary" icon="plus">Create your first rule</LinkButton>} />
      ) : (
        <Stack gap={6}>
          <Section title="What your rules say" description="Proven from fixed conditions and learned patterns alone. Rules that are off are left out, and a rule that looks at only part of a conversation is never counted as taking all of another rule’s mail.">
            <Stack gap={3}>
              {report.findings.length === 0 && <Alert tone="good" title="No rule is proven to block or repeat another">Overlaps that depend on the AI, or on conditions that only sometimes meet, cannot be proven this way. The emails below may still show some.</Alert>}
              {report.findings.map((finding) => <Finding key={`${finding.kind}:${finding.ruleId}`} finding={finding} byId={byId} order={order} link={link} edit={edit} />)}
            </Stack>
          </Section>

          <Section
            title="What happened on real emails"
            description={report.sample.emails ? <>Your last {emails(report.sample.emails)}{report.sample.oldest && <>, since <DateTime value={report.sample.oldest} dateOnly /></>}, compared with your rules as they are now.</> : undefined}
          >
            <Stack gap={3}>
              <Card flush>
                <SimpleTable
                  caption="Rules that met on the same emails"
                  columns={[{ header: "Rule that handled them" }, { header: "Other rule" }, { header: "What happened" }]}
                  empty={<EmptyState compact icon="mail" title={report.sample.emails ? "No two rules met on the same email" : "No emails handled yet"} description="As far as can be told from who sent an email and its subject." />}
                  rows={pairs.map((pair) => ({
                    key: `${pair.ruleId}:${pair.otherId}`,
                    cells: [
                      link(pair.ruleId), link(pair.otherId),
                      <div key="what" style={{ minWidth: 220 }}>
                        {pair.together > 0 && <div>Both matched {emails(pair.together)}.</div>}
                        {pair.missed > 0 && <div>On {emails(pair.missed)} the sender and subject fit {name(pair.otherId)} too, but only {name(pair.ruleId)} acted.</div>}
                      </div>,
                    ],
                  }))}
                />
              </Card>
              {report.shared.length > PAIRS && <span className="ui-muted">The {PAIRS} most common pairs are shown, of {report.shared.length}.</span>}
              <span className="ui-muted">The app keeps the sender and subject of an email, not its text. A rule that looks at anything else, or that asks the AI, only shows up here when it really matched.</span>
            </Stack>
          </Section>

          <Section title={`Nothing matched in ${QUIET_DAYS} days`}>
            <Stack gap={3}>
              {report.handledRecently < QUIET_MIN_EMAILS ? (
                <Alert tone="info">Only {emails(report.handledRecently)} came through in the last {QUIET_DAYS} days. That is too few to call a rule unused, so none are listed.</Alert>
              ) : report.quiet.length === 0 ? (
                <Alert tone="good">Every rule that has been on and unchanged for {QUIET_DAYS} days matched something, among {emails(report.handledRecently)}. Rules in a set are not judged, because the set decides when they work.</Alert>
              ) : (
                report.quiet.map((entry) => (
                  <Card key={entry.ruleId}>
                    <Row align="start" gap={3}>
                      <Grow style={{ flexBasis: 280 }}>
                        <strong>{link(entry.ruleId)}</strong>
                        <div className="ui-muted">
                          Matched none of the last {emails(report.handledRecently)}. {entry.lastMatch ? <>Its last match was <DateTime value={entry.lastMatch} dateOnly />.</> : "It has no match on record."} It may be waiting for rare mail, or its conditions may be too narrow.
                        </div>
                      </Grow>
                      <LinkButton size="sm" href={edit(entry.ruleId).href}>{edit(entry.ruleId).label}</LinkButton>
                    </Row>
                  </Card>
                ))
              )}
            </Stack>
          </Section>
        </Stack>
      )}
    </>
  );
}

type Edit = { href: string; label: string };

function Finding({ finding, byId, order, link, edit }: { finding: OverlapFinding; byId: Map<string, Rule>; order: string[]; link: (id: string) => ReactNode; edit: (id: string) => Edit }) {
  const rule = byId.get(finding.ruleId)!;
  if (finding.kind === "duplicate") {
    return (
      <Card>
        <Row align="start" gap={3}>
          <Grow style={{ flexBasis: 280 }}>
            <Badge tone="warn">{finding.sameActions ? "Duplicate" : "Same emails"}</Badge>
            <div style={{ marginTop: "var(--s-2)" }}>
              {link(finding.ruleId)} looks for exactly the same emails as {link(finding.otherId)}{finding.sameActions ? " and does the same with them. One of the two can go." : ", but does something else with them. You may want one rule that does both."}
              {finding.blocked && !finding.sameActions && " As it stands, the higher one gets every email and this one never acts."}
            </div>
          </Grow>
          <LinkButton size="sm" href={edit(finding.ruleId).href}>{edit(finding.ruleId).label}</LinkButton>
        </Row>
      </Card>
    );
  }
  const by = finding.byIds.map((id) => byId.get(id)!);
  const first = by.reduce((top, other) => (other.position < top.position ? other : top));
  const target = edit(finding.side === "above" ? first.id : rule.id);
  const takers = and(by.map((other) => `“${other.name}”`));
  return (
    <Card>
      <Row align="start" gap={3}>
        <Grow style={{ flexBasis: 280 }}>
          <Badge tone="bad">Never reached</Badge>
          <div style={{ marginTop: "var(--s-2)" }}>
            {finding.side === "above" ? (
              <>{link(finding.ruleId)} can never handle an email. {takers} above it already {by.length === 1 ? "catches" : "catch"} everything it looks for, and {by.length === 1 ? "stops" : "stop"} the search.</>
            ) : (
              <>{link(finding.ruleId)} can never handle an email. It has to ask the AI, and {takers} {by.length === 1 ? "catches" : "catch"} the same emails by fixed conditions, which are used first{finding.side === "below" ? " even though the rule is further down" : ""}.</>
            )}
          </div>
          <div className="ui-muted">
            {finding.side === "above" ? "Move it up, delete it, or let the rule above also check the rules below." : "Let this rule also check the rules below, give it fixed conditions of its own, or delete it."}
          </div>
        </Grow>
        <Row gap={2}>
          {finding.side === "above" && <MoveAboveButton order={order} ruleId={rule.id} ruleName={rule.name} aboveId={first.id} aboveName={first.name} />}
          <LinkButton size="sm" href={target.href}>{target.label}</LinkButton>
        </Row>
      </Row>
    </Card>
  );
}
