import { Alert, Badge, CodeBlock, DateTime, DescriptionList, Row, Stack } from "@/components/ui";
import { heldBackSentence } from "@app/core";
import { FilledNote } from "@/components/activity/FilledNote";
import { ACTION_LABEL, describeAction, matchedBy } from "@/lib/labels";
import { HOW, number, OUTCOME, outcomeOf, verdictOf, whenOf, type ResultRow } from "./types";

const TIER_TEXT: Record<number, string> = { 1: "Can be undone", 2: "Sends email; cannot be undone" };

/** Everything the dry run worked out for one email: the rule, how it matched, and each action with its verdict. */
export function ResultDetail({ result, showEmail = true }: { result: ResultRow; showEmail?: boolean }) {
  const outcome = OUTCOME[outcomeOf(result)];
  const tokens = result.tokensIn + result.tokensOut;

  return (
    <Stack gap={4}>
      <Row gap={2}>
        <Badge tone={outcome.tone}>{outcome.label}</Badge>
        {!result.authPass && <Badge tone="bad">Sender failed authentication</Badge>}
        {result.hadDecision && <Badge tone="info">Already handled</Badge>}
      </Row>

      {result.error && (
        <Alert tone="bad" title="This email could not be checked">
          {result.error}
        </Alert>
      )}

      <DescriptionList
        items={[
          ...(showEmail
            ? [
                { term: "From", detail: result.fromEmail },
                { term: "Subject", detail: result.subject || "(no subject)" },
                ...(result.receivedAt ? [{ term: "Received", detail: <DateTime value={result.receivedAt} /> }] : []),
              ]
            : []),
          ...(result.matches.length > 1
            ? [{
                term: `${result.matches.length} rules matched`,
                detail: (
                  <ol style={{ margin: 0, paddingLeft: "var(--s-5)" }}>
                    {result.matches.map((match) => (
                      <li key={match.ruleId}>
                        <strong>{match.ruleName}</strong>{" "}
                        <span className="ui-muted">{HOW[match.source] ?? match.source}{match.source === "static" || match.source === "pattern" ? "" : `, ${matchedBy(match)}`}. {match.reason}</span>
                      </li>
                    ))}
                  </ol>
                ),
              }]
            : [
          { term: "Rule", detail: result.matched ? result.ruleName : "None" },
          ...(result.matched && result.source ? [{ term: "How it matched", detail: HOW[result.source] ?? result.source }] : []),
          ...(result.matched && result.confidence !== null
            ? [{ term: "Confidence", detail: result.source === "model" ? `${Math.round(result.confidence * 100)}% (the AI's own estimate)` : result.source === "thread" ? `Decided by ${matchedBy(result.matches[0] ?? { source: "thread" })}` : "Certain: no AI was needed to pick the rule" }]
            : []),
          { term: "Reason", detail: result.reason },
              ]),
          ...(result.matched && result.heldBack?.length ? [{ term: "Left out", detail: heldBackSentence(result.heldBack) }] : []),
          ...(result.lead
            ? [{ term: "Lead found", detail: `${[result.lead.name, result.lead.company].filter(Boolean).join(", ") || "No name"} <${result.lead.email}>, read by ${result.lead.extractedBy === "parser" ? "the form parser" : "the AI"}` }]
            : []),
          {
            term: "AI use",
            detail: result.modelCalls === 0 ? "None" : `${number(result.modelCalls)} ${result.modelCalls === 1 ? "call" : "calls"}, ${number(tokens)} tokens${result.model ? ` (${result.model})` : ""}`,
          },
        ]}
      />

      {result.matched && (
        <Stack gap={3}>
          <strong>What {result.matches.length > 1 ? "the rules" : "the rule"} would do</strong>
          {result.actions.length === 0 && <span className="ui-muted">The rule has no actions.</span>}
          {result.actions.map((action, index) => {
            const verdict = verdictOf(action);
            const later = whenOf(action);
            const text = action.params.body ?? action.params.note;
            return (
              <Stack gap={2} key={index}>
                <Row gap={2}>
                  <strong>{ACTION_LABEL[action.type] ? describeAction(action.type, action.params) : action.type}</strong>
                  <Badge tone={verdict.tone}>{verdict.label}</Badge>
                </Row>
                {later && <span>{later}.</span>}
                <FilledNote filled={action.filled} />
                <span className="ui-muted">
                  {result.matches.length > 1 && action.ruleName ? `Asked for by “${action.ruleName}”. ` : ""}
                  {action.reason}.{action.dropped ? "" : ` ${TIER_TEXT[action.tier]}.`}
                </span>
                {text && (
                  <>
                    <span className="ui-muted">{action.generated ? "Text written by the AI for this dry run:" : action.params.subject ? `Subject: ${action.params.subject}` : "Text from the rule:"}</span>
                    <CodeBlock>{text}</CodeBlock>
                  </>
                )}
              </Stack>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}
