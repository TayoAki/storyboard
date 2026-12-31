import { getDb, listRules } from "@app/db";
import { ApiButton } from "@/components/Buttons";
import { RuleForm } from "@/components/RuleForm";
import { Badge, Card, EmptyState, Grow, PageHeader, Row, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { describeAction } from "@/lib/labels";

export const dynamic = "force-dynamic";

const TRUST: Record<string, string> = {
  suggest: "Suggest only",
  auto_reversible: "Auto for reversible actions",
  auto_all: "Auto, including sending",
};

export default async function RulesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const rules = await listRules(getDb(), account.id);

  return (
    <>
      <PageHeader title="Rules" description="Rules are checked top to bottom. Fixed conditions are tried first; the AI is only asked when they cannot decide." />
      <Stack gap={6}>
        <Stack gap={3}>
          {rules.length === 0 && <EmptyState icon="filter" title="No rules yet" description="Create your first rule below." />}
          {rules.map((rule) => (
            <Card key={rule.id}>
              <Row align="start" gap={3}>
                <Grow style={{ flexBasis: 260 }}>
                  <Row gap={2}>
                    <strong>{rule.name}</strong>
                    {rule.kind === "lead_source" && <Badge tone="good">Lead source</Badge>}
                    {!rule.enabled && <Badge>Off</Badge>}
                  </Row>
                  <div className="ui-muted">
                    {[
                      rule.conditions.from && `from ${rule.conditions.from}`,
                      rule.conditions.subject && `subject contains ${rule.conditions.subject}`,
                      rule.leadSource && `trusted senders: ${rule.leadSource.trustedSenders.join(", ")}`,
                      rule.instructions && `AI: “${rule.instructions}”`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  <div className="ui-muted">
                    Then:{" "}
                    {[rule.leadSource && `email the lead (up to ${rule.leadSource.dailyCap} a day)`, ...rule.actions.map((action) => describeAction(action.type, action.params ?? {}))]
                      .filter(Boolean)
                      .join(", ")}{" "}
                    · {TRUST[rule.trustLevel]}
                  </div>
                </Grow>
                <Row>
                  <ApiButton url={`/api/rules/${rule.id}`} method="PATCH" body={{ enabled: !rule.enabled }}>
                    {rule.enabled ? "Turn off" : "Turn on"}
                  </ApiButton>
                  <ApiButton url={`/api/rules/${rule.id}`} method="DELETE" variant="danger" confirm={`Delete the rule “${rule.name}”?`}>
                    Delete
                  </ApiButton>
                </Row>
              </Row>
            </Card>
          ))}
        </Stack>

        <Section title="New rule">
          <RuleForm />
        </Section>
      </Stack>
    </>
  );
}
