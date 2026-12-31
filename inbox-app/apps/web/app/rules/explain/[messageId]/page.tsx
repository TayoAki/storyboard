import { explainEmail, getDb } from "@app/db";
import { notFound } from "next/navigation";
import { ExplainStep } from "@/components/rules/ExplainStep";
import { Alert, Card, DateTime, DescriptionList, EmptyState, LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { SOURCE_TEXT, STATUS_TEXT } from "@/lib/labels";

export const dynamic = "force-dynamic";

/** The address arrives encoded; one that is not valid encoding is simply not an email we know. */
const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export default async function ExplainPage({ params }: { params: Promise<{ messageId: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const explanation = await explainEmail(getDb(), account, decode((await params).messageId));
  if (!explanation) notFound();
  const { decision, stored, steps } = explanation;
  const gone = stored.filter((match) => !match.ruleId || !steps.some((step) => step.rule.id === match.ruleId));

  return (
    <>
      <PageHeader
        eyebrow="Why did this happen?"
        title={decision.subject || "(no subject)"}
        description="Every rule in the order it is checked, and why it matched this email or not. Nothing here changes the email, and the AI is not asked again."
        actions={<LinkButton href="/rules/explain" icon="arrow-left">Other emails</LinkButton>}
      />
      <Stack gap={5}>
        <Card title="What happened" actions={<LinkButton size="sm" href={`/activity/${encodeURIComponent(decision.id)}`}>Full story</LinkButton>}>
          <DescriptionList
            items={[
              { term: "From", detail: decision.fromEmail },
              { term: "Handled", detail: <DateTime value={decision.at} /> },
              { term: "Result", detail: STATUS_TEXT[decision.status] ?? decision.status },
              { term: "Rule", detail: stored.length ? stored.map((match) => match.ruleName).join(", ") : "None" },
              { term: "Reason given", detail: decision.reason },
            ]}
          />
        </Card>
        {explanation.unreadable && <Alert tone="warn" title="Only the sender and subject could be checked">{explanation.unreadable}</Alert>}
        {gone.length > 0 && (
          <Alert tone="info" title="A rule that matched then is gone now" actions={<LinkButton size="sm" href="/rules/deleted">Deleted rules</LinkButton>}>
            {gone.map((match) => <div key={match.ruleName}>“{match.ruleName}” matched ({SOURCE_TEXT[match.source] ?? match.source}): {match.reason}</div>)}
          </Alert>
        )}
        <Section title="Your rules, one by one" description="Checked now, with the rules as they are today. Where that differs from what happened then, the rule says so.">
          <Stack gap={3}>
            {steps.length === 0 && <EmptyState icon="filter" title="You have no rules" action={<LinkButton href="/rules/new" variant="primary">Create a rule</LinkButton>} />}
            {steps.map((step, index) => <ExplainStep key={step.rule.id} step={step} index={index + 1} stored={stored.find((match) => match.ruleId === step.rule.id)} explanation={explanation} />)}
          </Stack>
        </Section>
      </Stack>
    </>
  );
}
