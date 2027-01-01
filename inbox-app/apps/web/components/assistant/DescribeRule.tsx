"use client";

import type { RuleDraft, RuleProposal } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, ErrorState, Field, FormActions, LinkButton, Row, Skeleton, Spinner, Stack, Textarea, apiRequest, useApi, useConfirm, useToast } from "@/components/ui";
import { ProposalEditor } from "./ProposalEditor";
import { problems, toPayload } from "./rule-draft";
import { usePolling } from "./usePolling";

/** Where the "describe a rule" flow is. Kept by the parent so switching tabs does not lose it. */
export type DescribeState = {
  text: string;
  step: "idle" | "working" | "ready" | "failed" | "created";
  draftId?: string;
  proposal?: RuleProposal;
  /** The proposal's rule with the user's edits. */
  rule?: RuleDraft;
  error?: string;
  created?: { id: string; name: string };
};
export const DESCRIBE_START: DescribeState = { text: "", step: "idle" };

const EXAMPLES = [
  "Label receipts and invoices, then archive them",
  "Star anything from my accountant at ledger@example.com",
  "When my website form reports a new lead, email them my welcome note",
  "Newsletters I did not ask for should skip the inbox",
  "Draft a reply when a customer asks about delivery times",
];

type DraftStatus = { status: "working" | "ready" | "failed"; proposal: RuleProposal | null; error: string | null };

export function DescribeRule({ state, onChange }: { state: DescribeState; onChange: (state: DescribeState) => void }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const trial = useApi();
  const confirm = useConfirm();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const { slow, lost } = usePolling<DraftStatus>(state.step === "working" && state.draftId ? `/api/assistant/drafts/${state.draftId}` : null, (draft) => {
    if (draft.status === "working") return false;
    if (draft.status === "ready" && draft.proposal) onChange({ ...state, step: "ready", proposal: draft.proposal, rule: draft.proposal.rule, error: undefined });
    else onChange({ ...state, step: "failed", error: draft.error ?? "The draft could not be written." });
    return true;
  });

  async function start(body: { request: string; feedback?: string; previousId?: string }) {
    setNameError(null);
    const result = await api.run<{ id: string }>("/api/assistant/drafts", { body, refresh: false });
    if (!result.ok) return onChange({ ...state, step: "failed", error: result.error });
    setFeedback(null);
    onChange({ ...state, step: "working", draftId: result.data.id, proposal: undefined, rule: undefined, error: undefined });
  }

  async function accept() {
    if (!state.rule || !state.draftId) return;
    setNameError(null);
    const result = await api.run<{ id: string }>("/api/rules", { body: toPayload(state.rule), refresh: false });
    if (!result.ok) {
      if (/already exists/i.test(result.error)) setNameError("You already have a rule with this name. Choose another.");
      return;
    }
    void apiRequest(`/api/assistant/drafts/${state.draftId}`, { method: "PATCH", body: { outcome: "accepted", ruleId: result.data.id } });
    toast.success("Rule created", state.rule.name);
    onChange({ text: "", step: "created", created: { id: result.data.id, name: state.rule.name } });
  }

  /** A dry run of the new rule alone: shows what it would do with the mail that is there, and can then do it. */
  async function tryIt(ruleId: string) {
    const result = await trial.run<{ id: string }>("/api/lab/runs", { body: { kind: "recent", limit: 50, ruleId }, refresh: false });
    if (result.ok) router.push(`/lab/runs/${result.data.id}`);
    else toast.error("The rule could not be tried", result.error);
  }

  async function discard() {
    if (!(await confirm({ title: "Discard this draft?", message: "Nothing has been created. Your description stays in the box.", confirmLabel: "Discard", danger: true }))) return;
    if (state.draftId) void apiRequest(`/api/assistant/drafts/${state.draftId}`, { method: "PATCH", body: { outcome: "discarded" } });
    onChange({ text: state.text, step: "idle" });
  }

  const todo = state.rule ? problems(state.rule) : [];
  const busy = state.step === "working";

  return (
    <Stack gap={5}>
      <Card>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (state.text.trim().length >= 3) void start({ request: state.text.trim() });
          }}
        >
          <Stack gap={3}>
            <Field label="Describe the rule" hint="Say which emails, and what should happen to them. You will see the rule before anything is created.">
              <Textarea rows={3} value={state.text} maxLength={4000} disabled={busy} onChange={(event) => onChange({ ...state, text: event.target.value })} placeholder="Label receipts and archive them" />
            </Field>
            {state.step !== "ready" && <Row gap={2} role="group" aria-label="Examples">
              <span className="ui-muted">Try:</span>
              {EXAMPLES.map((example) => (
                <Button key={example} size="sm" disabled={busy} style={{ textAlign: "left" }} onClick={() => onChange({ ...state, text: example })}>
                  {example}
                </Button>
              ))}
            </Row>}
            <FormActions>
              <Button type="submit" variant={state.step === "ready" ? "secondary" : "primary"} icon="zap" loading={busy || (api.busy && state.step !== "ready")} disabled={state.text.trim().length < 3}>
                {state.step === "ready" ? "Draft again from scratch" : "Draft the rule"}
              </Button>
            </FormActions>
          </Stack>
        </form>
      </Card>

      {busy && (
        <Card aria-busy="true">
          <Stack gap={3}>
            <Spinner label="Writing a rule from your description" />
            <span className="ui-muted">Writing a rule from your description. This usually takes a few seconds.</span>
            <Skeleton lines={4} />
            {(slow || lost) && (
              <Alert tone="warn" title="This is taking longer than usual" actions={<Button size="sm" onClick={() => onChange({ ...state, step: "idle" })}>Stop waiting</Button>}>
                {lost ? "The page cannot reach the server right now." : "The request is queued. If nothing happens, check that the worker is running (pnpm dev:worker)."}
              </Alert>
            )}
          </Stack>
        </Card>
      )}

      {state.step === "failed" && (
        <ErrorState
          title="No rule was drafted"
          message={state.error}
          action={<Button onClick={() => start({ request: state.text.trim() })} disabled={state.text.trim().length < 3} loading={api.busy}>Try again</Button>}
        />
      )}

      {state.step === "created" && state.created && (
        <Alert tone="good" title={`Rule “${state.created.name}” created`} actions={<><Button size="sm" variant="primary" icon="eye" loading={trial.busy} onClick={() => tryIt(state.created!.id)}>Try it on recent mail</Button><LinkButton size="sm" href="/rules" iconEnd="arrow-right">See your rules</LinkButton></>}>
          It applies to new emails from now on. Describe another rule above whenever you like.
        </Alert>
      )}

      {state.step === "ready" && state.proposal && state.rule && (
        <Card title="Proposed rule" description="Nothing is created until you accept.">
          <Stack gap={5}>
            {state.proposal.explanation && <p style={{ margin: 0 }}>{state.proposal.explanation}</p>}
            {state.proposal.unsure.length > 0 && (
              <Alert tone="warn" title="Check these before you accept">
                <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
                  {state.proposal.unsure.map((note) => <li key={note}>{note}</li>)}
                </ul>
              </Alert>
            )}
            <ProposalEditor value={state.rule} onChange={(rule) => onChange({ ...state, rule })} nameError={nameError} folded key={state.draftId} />
            {todo.length > 0 && (
              <Alert tone="info" title="Still needed">
                <ul style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
                  {todo.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </Alert>
            )}
            {feedback !== null && (
              <Field label="What should be different?" hint="The assistant drafts again from its last version, so changes you made in the form above are not kept.">
                <Textarea rows={2} value={feedback} maxLength={1500} data-autofocus onChange={(event) => setFeedback(event.target.value)} placeholder="Do not archive them, only label" />
              </Field>
            )}
            <FormActions error={nameError ? null : api.error}>
              {feedback === null ? (
                <>
                  <Button variant="primary" icon="check" loading={api.busy} disabled={todo.length > 0} onClick={accept}>Accept and create rule</Button>
                  <Button icon="refresh" onClick={() => setFeedback("")}>Try again with feedback</Button>
                  <Button variant="ghost" onClick={discard}>Discard</Button>
                </>
              ) : (
                <>
                  <Button variant="primary" icon="refresh" loading={api.busy} disabled={feedback.trim().length === 0} onClick={() => start({ request: state.text.trim() || "rule", feedback: feedback.trim(), previousId: state.draftId })}>
                    Draft again
                  </Button>
                  <Button onClick={() => setFeedback(null)}>Cancel</Button>
                </>
              )}
            </FormActions>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
