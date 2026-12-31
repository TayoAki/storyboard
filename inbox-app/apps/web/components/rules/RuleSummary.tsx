import { Card, Stack } from "@/components/ui";
import { describeRule, type RuleLike } from "./summary";

/** The rule in plain words. Server-safe, so list and detail pages can render it too. */
export function RuleSentence({ rule }: { rule: RuleLike }) {
  const text = describeRule(rule);
  return (
    <Stack gap={2}>
      <div>
        <strong>When</strong> an email {text.when}
      </div>
      <div>
        <strong>Then</strong> {text.then}
      </div>
      {text.conversation && (
        <div>
          <strong>In a conversation</strong> {text.conversation.charAt(0).toLowerCase() + text.conversation.slice(1)}
        </div>
      )}
      {text.also && (
        <div>
          <strong>After that</strong> the rules below this one are checked too
        </div>
      )}
      <div>
        <strong>Trust</strong> {text.trust}
      </div>
    </Stack>
  );
}

export function RuleSummaryCard({ rule, problems }: { rule: RuleLike; problems: number }) {
  return (
    <Card title="In plain words" description="Updates as you build.">
      <div aria-live="polite">
        <RuleSentence rule={rule} />
        {problems > 0 && (
          <p className="ui-muted" style={{ marginTop: "var(--s-3)", marginBottom: 0 }}>
            {problems === 1 ? "1 thing still needs" : `${problems} things still need`} filling in before this can be saved.
          </p>
        )}
      </div>
    </Card>
  );
}
