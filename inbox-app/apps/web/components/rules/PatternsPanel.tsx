"use client";

import { useState } from "react";
import {
  Badge, Button, Card, DateTime, EmptyState, Field, FormActions, Grid, Grow, Input, RadioGroup, Row, Select, Stack, Table, useApi, useConfirm, useToast,
  type Column,
} from "@/components/ui";

export type PatternItem = { id: string; field: "from" | "subject"; value: string; exclude: boolean; source: "user" | "approved" | "rejected"; createdAt: string | Date };
export type SuggestionItem = { value: string; exclude: boolean; count: number; lastSeen: string | Date };

const what = (pattern: { field: string; value: string }) => (pattern.field === "from" ? (pattern.value.startsWith("@") ? `Anyone at ${pattern.value}` : `Sender is ${pattern.value}`) : `Subject contains “${pattern.value}”`);
const Effect = ({ exclude }: { exclude: boolean }) => (exclude ? <Badge tone="bad" icon="x-circle">Never match</Badge> : <Badge tone="good" icon="check-circle">Always match</Badge>);

/** A rule's learned patterns: suggestions from history, the current patterns, and a form to add one. */
export function PatternsPanel(props: { ruleId: string; ruleName: string; sendsOnPattern: boolean; isLeadRule: boolean; patterns: PatternItem[]; suggestions: SuggestionItem[] }) {
  const { ruleId, ruleName, patterns, suggestions } = props;
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [field, setField] = useState<"from" | "subject">("from");
  const [value, setValue] = useState("");
  const [effect, setEffect] = useState<"include" | "exclude">("include");
  const [formError, setFormError] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);

  async function decide(suggestion: SuggestionItem, decision: "accept" | "dismiss") {
    setWorking(`${decision}:${suggestion.value}`);
    const result = await api.run("/api/patterns/suggestions", { body: { ruleId, value: suggestion.value, exclude: suggestion.exclude, decision } });
    setWorking(null);
    if (!result.ok) toast.error("That did not work", result.error);
    else if (decision === "accept") toast.success("Pattern added", `${suggestion.value} will ${suggestion.exclude ? "never" : "always"} match “${ruleName}”.`);
    else toast.success("Suggestion dismissed");
  }

  async function add() {
    if (!value.trim()) return setFormError(field === "from" ? "Enter an address or an @domain." : "Enter the subject text to look for.");
    const result = await api.run("/api/patterns", { body: { ruleId, field, value, exclude: effect === "exclude" } });
    if (!result.ok) return setFormError(result.error);
    setFormError(null);
    setValue("");
    toast.success("Pattern added");
  }

  async function remove(pattern: PatternItem) {
    const ok = await confirm({
      title: "Remove this pattern?",
      message: `${what(pattern)}: ${pattern.exclude ? "these emails can match the rule again." : "these emails go back to the rule’s conditions and the AI."}`,
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    const result = await api.run(`/api/patterns/${pattern.id}`, { method: "DELETE" });
    if (result.ok) toast.success("Pattern removed");
    else toast.error("Could not remove the pattern", result.error);
  }

  const columns: Column<PatternItem>[] = [
    { key: "value", header: "Emails", sortable: true, cell: (row) => what(row) },
    { key: "exclude", header: "Effect", cell: (row) => <Effect exclude={row.exclude} /> },
    { key: "source", header: "Added", cell: (row) => (row.source === "user" ? "By you" : "From a suggestion") },
    { key: "createdAt", header: "On", sortable: true, nowrap: true, cell: (row) => <DateTime value={row.createdAt} dateOnly /> },
  ];

  return (
    <Stack gap={5}>
      <Card title="What a pattern does">
        <Stack gap={2}>
          <div>
            A pattern is a shortcut you give this rule, so it stops depending on the AI for emails you already know about.
          </div>
          <ul style={{ margin: 0, paddingLeft: "var(--s-5)" }}>
            <li><strong>Always match:</strong> an email from that sender (or with that subject) is handled by this rule at once, with no AI call. A rule higher in the list still gets the email if it claims it first.</li>
            <li><strong>Never match:</strong> this rule skips the email, even when its conditions or the AI would have picked it. Other rules can still handle it.</li>
          </ul>
          <div className="ui-muted">
            {props.isLeadRule
              ? "A lead found through a pattern waits for your approval. Only your trusted senders can trigger an automatic lead email. With auto mode on, so can a lead who writes in directly, if the AI finds them."
              : props.sendsOnPattern
                ? "This rule may send email on its own. An “always match” pattern counts as your decision, not the AI’s, so its fixed reply or forward will then run without asking for those emails."
                : "Patterns do not change what is allowed to run on its own. That is set by the rule’s trust level."}
          </div>
        </Stack>
      </Card>

      {suggestions.length > 0 && (
        <Card title="Suggested from what happened" description="Worked out from emails the AI matched to this rule in the last 90 days, and what you did about them.">
          <Stack gap={3}>
            {suggestions.map((suggestion) => (
              <Row key={`${suggestion.value}:${suggestion.exclude}`} align="start" gap={3}>
                <Grow style={{ flexBasis: 260 }}>
                  <Row gap={2}>
                    <strong>{suggestion.value}</strong>
                    <Effect exclude={suggestion.exclude} />
                  </Row>
                  <div className="ui-muted">
                    {suggestion.exclude
                      ? `You rejected or undid what this rule did for ${suggestion.count} emails from this sender.`
                      : `The AI matched ${suggestion.count} emails from this sender to this rule, and the actions ran or were approved each time.`}
                  </div>
                </Grow>
                <Row gap={2}>
                  <Button size="sm" variant="primary" loading={working === `accept:${suggestion.value}`} disabled={api.busy} onClick={() => decide(suggestion, "accept")}>
                    {suggestion.exclude ? "Never match" : "Always match"}
                  </Button>
                  <Button size="sm" variant="ghost" loading={working === `dismiss:${suggestion.value}`} disabled={api.busy} onClick={() => decide(suggestion, "dismiss")}>
                    Dismiss
                  </Button>
                </Row>
              </Row>
            ))}
          </Stack>
        </Card>
      )}

      <Card flush title="Patterns for this rule">
        <Table
          caption={`Learned patterns for ${ruleName}`}
          columns={columns}
          rows={patterns}
          rowKey={(row) => row.id}
          empty={<EmptyState compact icon="zap" title="No patterns yet" description={suggestions.length ? "Accept a suggestion above, or add one below." : "Add one below. Suggestions appear here once the AI has matched a few emails to this rule."} />}
          rowActions={(row) => <Button size="sm" disabled={api.busy} onClick={() => remove(row)}>Remove</Button>}
        />
      </Card>

      <Card title="Add a pattern">
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <Stack gap={4}>
            <Grid min={220}>
              <Field label="Look at">
                <Select value={field} onChange={(event) => { setField(event.target.value as typeof field); setFormError(null); }} options={[{ value: "from", label: "The sender" }, { value: "subject", label: "The subject" }]} />
              </Field>
              <Field
                label={field === "from" ? "Sender" : "Subject contains"}
                required
                hint={field === "from" ? "A full address, or @example.com for everyone at a domain." : "One word or phrase. Capitals do not matter."}
                error={formError ?? undefined}
              >
                <Input value={value} onChange={(event) => { setValue(event.target.value); setFormError(null); }} placeholder={field === "from" ? "news@example.com" : "weekly digest"} autoComplete="off" />
              </Field>
            </Grid>
            <RadioGroup
              label="What should this rule do with those emails?"
              name="effect"
              value={effect}
              onChange={(next) => setEffect(next as typeof effect)}
              options={[
                { value: "include", label: "Always match", hint: "Handle them with this rule, without asking the AI." },
                { value: "exclude", label: "Never match", hint: "Leave them alone, whatever the conditions or the AI say." },
              ]}
            />
            <FormActions>
              <Button type="submit" icon="plus" loading={api.busy && !working}>Add pattern</Button>
            </FormActions>
          </Stack>
        </form>
      </Card>
    </Stack>
  );
}
