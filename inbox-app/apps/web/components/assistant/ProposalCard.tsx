"use client";

import type { AssistantProposalRow, RuleDraft } from "@app/db";
import { useState } from "react";
import { Alert, Badge, Button, Card, FormActions, LinkButton, Row, Stack, apiRequest, useApi, useToast } from "@/components/ui";
import { ProposalEditor } from "./ProposalEditor";
import { problems, summarize, toPayload } from "./rule-draft";

type Status = AssistantProposalRow["status"];

/**
 * One change the assistant suggested. Nothing happens until the user presses
 * the confirming button, which calls the ordinary rules API; the card then
 * records the decision.
 */
export function ProposalCard({ proposal, onDecided }: { proposal: AssistantProposalRow; onDecided: (id: string, status: Status) => void }) {
  const api = useApi();
  const toast = useToast();
  const payload = proposal.payload;
  const suggested = payload.kind === "set_rule_enabled" ? null : payload.proposal;
  // An adjusted rule is saved as a new rule beside the original, so it needs its own name.
  const [rule, setRule] = useState<RuleDraft | null>(() =>
    !suggested ? null : payload.kind === "adjust_rule" && suggested.rule.name.trim().toLowerCase() === payload.ruleName.trim().toLowerCase()
      ? { ...suggested.rule, name: `${suggested.rule.name} (updated)`.slice(0, 80) }
      : suggested.rule,
  );
  const [editing, setEditing] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const record = async (status: Status, ruleId?: string) => {
    await apiRequest(`/api/assistant/proposals/${proposal.id}`, { method: "PATCH", body: { status, ruleId } });
    onDecided(proposal.id, status);
  };

  async function confirmToggle() {
    if (payload.kind !== "set_rule_enabled") return;
    setProblem(null);
    const result = await api.run(`/api/rules/${payload.ruleId}`, { method: "PATCH", body: { enabled: payload.enabled }, refresh: false });
    if (!result.ok) return setProblem(result.error === "Not found" ? "That rule no longer exists." : result.error);
    toast.success(payload.enabled ? "Rule turned on" : "Rule turned off", payload.ruleName);
    await record("accepted", payload.ruleId);
  }

  async function confirmRule() {
    if (!rule || payload.kind === "set_rule_enabled") return;
    setProblem(null);
    setNameError(null);
    const created = await api.run<{ id: string }>("/api/rules", { body: toPayload(rule), refresh: false });
    if (!created.ok) {
      if (/already exists/i.test(created.error)) {
        setNameError("You already have a rule with this name. Choose another.");
        setEditing(true);
      } else setProblem(created.error);
      return;
    }
    if (payload.kind === "adjust_rule") {
      const off = await api.run(`/api/rules/${payload.ruleId}`, { method: "PATCH", body: { enabled: false }, refresh: false });
      if (off.ok) toast.success("Updated rule created", `“${payload.ruleName}” is now off.`);
      else toast({ title: "Updated rule created", description: `“${payload.ruleName}” could not be turned off. Turn it off on the Rules screen so both do not run.`, tone: "warn" });
    } else toast.success("Rule created", rule.name);
    await record("accepted", created.data.id);
  }

  const title =
    payload.kind === "set_rule_enabled" ? `Turn ${payload.enabled ? "on" : "off"} “${payload.ruleName}”` : payload.kind === "adjust_rule" ? `Change “${payload.ruleName}”` : `New rule: ${rule?.name ?? ""}`;
  const todo = rule ? problems(rule) : [];
  const done = proposal.status !== "open";

  return (
    <Card tone={proposal.status === "accepted" ? "good" : undefined} data-testid="proposal-card">
      <Stack gap={3}>
        <Row justify="between" align="start">
          <strong>{title}</strong>
          {proposal.status === "open" && <Badge tone="warn" icon="clock">Waiting for you</Badge>}
          {proposal.status === "accepted" && <Badge tone="good" icon="check">Done</Badge>}
          {proposal.status === "dismissed" && <Badge>Dismissed</Badge>}
        </Row>

        {payload.kind === "set_rule_enabled" && (
          <span className="ui-muted">{payload.enabled ? "The rule will start acting on new emails." : "The rule stops acting on new emails. Nothing it already did is changed, and you can turn it back on."}</span>
        )}
        {payload.kind === "adjust_rule" && !done && (
          <span className="ui-muted">Rules cannot be edited in place yet, so this creates the changed rule under a new name and turns “{payload.ruleName}” off. The original is kept.</span>
        )}
        {rule && suggested && (
          <>
            {!editing && <p style={{ margin: 0 }}>{summarize(rule)}</p>}
            {suggested.explanation && !done && <span className="ui-muted">{suggested.explanation}</span>}
            {suggested.unsure.length > 0 && !done && (
              <Alert tone="warn" title="Check these first">
                <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>{suggested.unsure.map((note) => <li key={note}>{note}</li>)}</ul>
              </Alert>
            )}
            {editing && !done && <ProposalEditor value={rule} onChange={setRule} nameError={nameError} />}
            {!done && todo.length > 0 && (
              <Alert tone="info" title="Still needed">
                <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>{todo.map((item) => <li key={item}>{item}</li>)}</ul>
              </Alert>
            )}
          </>
        )}

        {!done && (
          <FormActions error={problem}>
            {payload.kind === "set_rule_enabled" ? (
              <Button variant="primary" size="sm" loading={api.busy} onClick={confirmToggle}>{payload.enabled ? "Turn on" : "Turn off"}</Button>
            ) : (
              <>
                <Button variant="primary" size="sm" icon="check" loading={api.busy} disabled={todo.length > 0} onClick={confirmRule}>
                  {payload.kind === "adjust_rule" ? "Create changed rule" : "Create rule"}
                </Button>
                <Button size="sm" icon="edit" aria-expanded={editing} onClick={() => setEditing((open) => !open)}>{editing ? "Hide the details" : "Review and edit"}</Button>
              </>
            )}
            <Button variant="ghost" size="sm" disabled={api.busy} onClick={() => record("dismissed")}>Dismiss</Button>
          </FormActions>
        )}
        {proposal.status === "accepted" && <Row><LinkButton size="sm" href="/rules" iconEnd="arrow-right">See your rules</LinkButton></Row>}
      </Stack>
    </Card>
  );
}
