import { explainEmail, getDb, type EmailExplanation } from "@app/db";
import { notFound } from "next/navigation";
import { ExplainStep } from "@/components/rules/ExplainStep";
import { Alert, Card, DateTime, DescriptionList, EmptyState, LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { matchedBy, STATUS_TEXT } from "@/lib/labels";

export const dynamic = "force-dynamic";

/** The address arrives encoded; one that is not valid encoding is simply not an email we know. */
const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Where the email stands, in the words the conversation settings use. */
function placeText({ place, outbound }: EmailExplanation): string {
  if (outbound) return "You sent it";
  const first = place.first === null ? "It could not be found out whether this is the first message" : place.first ? "The first message" : "A later message";
  const mine = place.userTookPart === null ? "nor whether you had written before it" : place.userTookPart ? "and you had written before it" : "and you had not written before it";
  return place.first ? first : `${first}, ${mine}`;
}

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
        <Card title="What happened" actions={<><LinkButton size="sm" href={`/rules/conversations/${encodeURIComponent(decision.threadId)}`}>Whole conversation</LinkButton><LinkButton size="sm" href={`/activity/${encodeURIComponent(decision.id)}`}>Full story</LinkButton></>}>
          <DescriptionList
            items={[
              { term: "From", detail: decision.fromEmail },
              { term: "Handled", detail: <DateTime value={decision.at} /> },
              { term: "Result", detail: STATUS_TEXT[decision.status] ?? decision.status },
              { term: "Rule", detail: stored.length ? stored.map((match) => match.ruleName).join(", ") : "None" },
              { term: "Reason given", detail: decision.reason },
              { term: "In its conversation", detail: placeText(explanation) },
            ]}
          />
        </Card>
        {explanation.unreadable && <Alert tone="warn" title="Only the sender and subject could be checked">{explanation.unreadable}</Alert>}
        {gone.length > 0 && (
          <Alert tone="info" title="A rule that matched then is gone now" actions={<LinkButton size="sm" href="/rules/deleted">Deleted rules</LinkButton>}>
            {gone.map((match) => <div key={match.ruleName}>“{match.ruleName}” matched by {matchedBy(match)}: {match.reason}</div>)}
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
