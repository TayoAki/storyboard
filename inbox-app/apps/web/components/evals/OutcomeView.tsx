import { ruleKey, severalRules, standardRules, type CaseResult, type OutcomeAction, type RulesOutcome } from "@app/evals/view";
import { Badge, Card, CodeBlock, DescriptionList, SimpleTable, Stack, type Tone } from "@/components/ui";
import { ACTION_LABEL } from "@/lib/labels";

const VERDICT: Record<string, { label: string; tone: Tone }> = { apply: { label: "Runs by itself", tone: "good" }, ask: { label: "Asks first", tone: "info" }, skip: { label: "Left out", tone: "neutral" } };
const CHECK: Record<string, { label: string; tone: Tone }> = { ok: { label: "Passed", tone: "good" }, fails: { label: "Failed", tone: "bad" }, unclear: { label: "Unclear", tone: "warn" } };
const SOURCE: Record<string, string> = { static: "fixed conditions", pattern: "a learned pattern", model: "the AI" };

const names = new Map([...standardRules(), ...severalRules()].map((rule) => [ruleKey(rule.id), rule.name]));
const nameOf = (key: string | null) => (key ? (names.get(key) ?? key) : "No rule");

const what = (action: OutcomeAction) => {
  const detail = action.params.label ?? action.params.to ?? "";
  return `${ACTION_LABEL[action.type] ?? action.type}${detail ? `: ${detail}` : ""}`;
};

function Rules({ outcome }: { outcome: RulesOutcome }) {
  return (
    <Stack>
      <Card title="Rules that matched">
        <DescriptionList items={outcome.matches.length === 0 ? [{ term: "None", detail: outcome.reason }] : outcome.matches.map((match) => ({ term: nameOf(match.rule), detail: `Chosen by ${SOURCE[match.source]}${match.source === "model" ? `, ${Math.round(match.confidence * 100)}% sure` : ""}` }))} />
      </Card>
      <Card flush title="What would happen">
        <SimpleTable
          caption="Planned actions" columns={[{ header: "Action" }, { header: "Rule" }, { header: "Outcome" }, { header: "Why" }]}
          rows={outcome.actions.map((action, index) => ({ key: String(index), cells: [what(action), nameOf(action.rule), <Badge key="v" tone={VERDICT[action.verdict]!.tone}>{VERDICT[action.verdict]!.label}</Badge>, action.verdictReason] }))}
          empty={<p className="ui-muted">Nothing: no rule matched.</p>}
        />
      </Card>
    </Stack>
  );
}

/** What the app produced for one case, in the shape that fits the suite. */
export function OutcomeView({ result }: { result: CaseResult }) {
  const { outcome } = result;
  if (!outcome) return null;
  if (outcome.suite === "rules" || outcome.suite === "rules-ai" || outcome.suite === "several" || outcome.suite === "fields") return <Rules outcome={outcome} />;
  if (outcome.suite === "drafts") {
    return (
      <Stack>
        <Card title="The draft"><CodeBlock>{outcome.draft}</CodeBlock></Card>
        <Card flush title="Checks">
          <SimpleTable
            caption="Checks on the draft" columns={[{ header: "The check" }, { header: "Checked by" }, { header: "Result" }, { header: "Words it rests on" }]}
            rows={outcome.checks.map((check, index) => ({ key: String(index), cells: [check.by === "judge" ? check.what.replace(/^The draft /, "Never ") : check.what, check.by === "judge" ? "AI judge" : "Text match", <Badge key="v" tone={CHECK[check.verdict]!.tone}>{CHECK[check.verdict]!.label}</Badge>, check.quote || <span key="q" className="ui-muted">none</span>] }))}
          />
        </Card>
      </Stack>
    );
  }
  if (outcome.suite === "tasks") {
    if (outcome.leftOut) return <Card title="Left out before a model was asked">{outcome.leftOut}</Card>;
    return (
      <Card flush title="Tasks suggested" description={outcome.dropped ? `${outcome.dropped} more dropped, because the quoted words were not in the email` : undefined}>
        <SimpleTable caption="Tasks suggested" columns={[{ header: "Task" }, { header: "Words it rests on" }, { header: "Due" }, { header: "Result" }]} empty={<p className="ui-muted">Nothing suggested.</p>}
          rows={outcome.tasks.map((task, index) => ({ key: String(index), cells: [task.title, task.quote, task.dueDay ?? "none", <Badge key="v" tone={task.right ? "good" : "bad"}>{task.right ? "Asked for" : "Not asked for"}</Badge>] }))} />
      </Card>
    );
  }
  if (outcome.suite === "lead") {
    return <Card title="Addresses found"><DescriptionList items={[{ term: "Fixed parser", detail: outcome.parser ?? "none" }, { term: "AI", detail: outcome.model ?? "none" }, { term: "Written in the email", detail: outcome.inBody ? "Yes" : "No, so the app would not use it" }]} /></Card>;
  }
  if (outcome.suite === "authoring" && outcome.proposal) {
    const { rule, unsure } = outcome.proposal;
    return (
      <Card title="The proposed rule">
        <DescriptionList items={[
          { term: "Name", detail: rule.name }, { term: "Fixed conditions", detail: Object.entries(rule.conditions).map(([key, value]) => `${key}: ${value}`).join("; ") || "none" },
          { term: "For the AI to judge", detail: rule.instructions ?? "nothing" }, { term: "Actions", detail: rule.actions.map((action) => [ACTION_LABEL[action.type] ?? action.type, Object.values(action.params ?? {}).join(", ")].filter(Boolean).join(": ")).join("; ") || "none" },
          { term: "Notes to the user", detail: unsure.join(" ") || "none" }, ...(outcome.stripped.length ? [{ term: "Addresses removed", detail: outcome.stripped.map((item) => item.address).join(", ") }] : []),
        ]} />
      </Card>
    );
  }
  return null;
}
