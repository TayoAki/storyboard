"use client";

import type { AssistantProposalRow, RuleDraft } from "@app/db";
import type { Rule } from "@app/core";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, FormActions, LinkButton, Row, Stack, apiRequest, useApi, useToast } from "@/components/ui";
import { ProposalEditor } from "./ProposalEditor";
import { RuleChange, type CurrentRule } from "./RuleChange";
import { applySuggestion, notesFor, problems, ruleLines, summarize, toPayload } from "./rule-draft";

type Status = AssistantProposalRow["status"];

/**
 * One change the assistant suggested. Nothing happens until the user presses
 * the confirming button, which calls the ordinary rules API; the card then
 * records the decision. A change to an existing rule is saved onto that rule
 * (PUT /api/rules/[id]), which keeps its place in the list, and the card
 * shows the rule before and after first.
 */
export function ProposalCard({ proposal, onDecided }: { proposal: AssistantProposalRow; onDecided: (id: string, status: Status) => void }) {
  const api = useApi();
  const toast = useToast();
  const payload = proposal.payload;
  const suggested = payload.kind === "set_rule_enabled" ? null : payload.proposal;
  const [rule, setRule] = useState<RuleDraft | null>(() => suggested?.rule ?? null);
  const adjusting = payload.kind === "adjust_rule";
  const open = proposal.status === "open";
  // The rule as it is now, to show what the change does to it. Only needed while the suggestion is undecided.
  const [current, setCurrent] = useState<CurrentRule>({ status: "loading" });
  const targetId = payload.kind === "adjust_rule" ? payload.ruleId : null;
  useEffect(() => {
    if (!targetId || !open) return;
    let live = true;
    void apiRequest<{ rule: Rule }>(`/api/rules/${targetId}`, { method: "GET" }).then((result) => {
      if (!live) return;
      if (result.ok) {
        const { id: _id, position: _position, ...draft } = result.data.rule;
        const now: RuleDraft = { ...draft, instructions: draft.instructions ?? null, leadSource: draft.leadSource ?? null };
        setCurrent({ status: "ready", rule: now });
        // What the suggestion did not mention stays as it is now.
        if (suggested) setRule(applySuggestion(now, suggested));
      } else setCurrent(/no longer exists|not found/i.test(result.error) ? { status: "gone" } : { status: "failed", error: result.error });
    });
    return () => {
      live = false;
    };
  }, [targetId, open]);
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
    const result = await api.run(`/api/rules/${payload.ruleId}`, { method: "PATCH", body: { enabled: payload.enabled, via: "assistant" }, refresh: false });
    if (!result.ok) return setProblem(result.error === "Not found" ? "That rule no longer exists." : result.error);
    toast.success(payload.enabled ? "Rule turned on" : "Rule turned off", payload.ruleName);
    await record("accepted", payload.ruleId);
  }

  async function confirmRule() {
    if (!rule || payload.kind === "set_rule_enabled") return;
    setProblem(null);
    setNameError(null);
    const nameTaken = () => {
      setNameError("You already have another rule with this name. Choose another.");
      setEditing(true);
    };
    if (payload.kind === "adjust_rule") {
      // Change the rule itself. Its id, its place in the list and its history stay as they are.
      const saved = await api.run(`/api/rules/${payload.ruleId}`, { method: "PUT", body: toPayload(rule), refresh: false });
      if (!saved.ok) {
        if (/already exists/i.test(saved.error)) nameTaken();
        else if (/no longer exists/i.test(saved.error)) setCurrent({ status: "gone" });
        else setProblem(saved.error);
        return;
      }
      toast.success("Rule changed", rule.name);
      await record("accepted", payload.ruleId);
      return;
    }
    const created = await api.run<{ id: string }>("/api/rules", { body: toPayload(rule), refresh: false });
    if (!created.ok) {
      if (/already exists/i.test(created.error)) nameTaken();
      else setProblem(created.error);
      return;
    }
    toast.success("Rule created", rule.name);
    await record("accepted", created.data.id);
  }

  const title =
    payload.kind === "set_rule_enabled" ? `Turn ${payload.enabled ? "on" : "off"} “${payload.ruleName}”` : payload.kind === "adjust_rule" ? `Change “${payload.ruleName}”` : `New rule: ${rule?.name ?? ""}`;
  const notes = !suggested ? [] : current.status === "ready" ? notesFor(current.rule, suggested.unsure) : suggested.unsure;
  const todo = rule ? problems(rule) : [];
  const done = !open;
  // A change can only be confirmed once the user has been shown what it changes, and only if it changes something.
  const unchanged = adjusting && rule !== null && current.status === "ready" && ruleLines(current.rule) === ruleLines(rule);
  const blocked = adjusting && (current.status !== "ready" || unchanged);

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
          <span className="ui-muted">This changes the rule itself. It keeps its place in your list, and nothing it already did is touched. Nothing is saved until you press “Change rule”.</span>
        )}
        {rule && suggested && (
          <>
            {payload.kind === "adjust_rule" && !done ? <RuleChange current={current} after={rule} ruleName={payload.ruleName} /> : !editing && <p style={{ margin: 0 }}>{summarize(rule)}</p>}
            {suggested.explanation && !done && <span className="ui-muted">{suggested.explanation}</span>}
            {notes.length > 0 && !done && (
              <Alert tone="warn" title="Check these first">
                <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>{notes.map((note) => <li key={note}>{note}</li>)}</ul>
              </Alert>
            )}
            {editing && !done && <ProposalEditor value={rule} onChange={setRule} nameError={nameError} existing={adjusting} />}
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
                <Button variant="primary" size="sm" icon="check" loading={api.busy} disabled={todo.length > 0 || blocked} onClick={confirmRule}>
                  {adjusting ? "Change rule" : "Create rule"}
                </Button>
                <Button size="sm" icon="edit" aria-expanded={editing} disabled={adjusting && current.status !== "ready"} onClick={() => setEditing((open) => !open)}>{editing ? "Hide the details" : "Review and edit"}</Button>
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
