"use client";

import { Button, Row, useApi, useConfirm, useToast } from "@/components/ui";

type Decision = "accept" | "dismiss" | "undo" | "reopen";
type Props = {
  id: string; state: "noticed" | "suggested" | "learned" | "dismissed" | "undone"; kind: "rule" | "cold" | "category"; exclude: boolean; sender: string; effect: string;
  /** Matching this rule can send email by itself. */
  ruleSends: boolean;
  size?: "sm" | "md";
};
const DONE: Record<Decision, string> = { accept: "Learned", dismiss: "Dismissed. It will not be suggested again", undo: "Undone", reopen: "It can be suggested again" };

/** Accept, dismiss, undo or reopen one thing the app could learn. */
export function DecisionButtons({ id, state, kind, exclude, sender, effect, ruleSends, size = "sm" }: Props) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();

  async function decide(decision: Decision) {
    if (decision === "accept") {
      const message =
        kind === "rule" && !exclude && ruleSends
          ? `This rule can send email. If you add ${sender}, their email counts as chosen by you, so the rule’s reply or forward may go out without asking first.`
          : kind === "cold" && exclude
            ? `${sender} is never judged again, and what the filter did to their other emails is undone.`
            : null;
      if (message && !(await confirm({ title: `${effect}?`, message, confirmLabel: "Learn this" }))) return;
    }
    if (decision === "undo" && !(await confirm({ title: "Undo this?", message: "Future emails go back to how they were handled before, and this is not suggested again. Emails already handled stay as they are.", confirmLabel: "Undo" }))) return;
    const result = await api.run(`/api/learning/items/${id}`, { body: { decision } });
    if (result.ok) toast.success(DONE[decision], decision === "accept" ? `${effect}: ${sender}` : undefined);
    else toast.error("That did not work", result.error);
  }

  return (
    <Row gap={2}>
      {state === "suggested" && <Button size={size} variant="primary" loading={api.busy} onClick={() => decide("accept")}>Learn this</Button>}
      {(state === "suggested" || (state === "noticed" && size === "md")) && <Button size={size} disabled={api.busy} onClick={() => decide("dismiss")}>Dismiss</Button>}
      {state === "learned" && <Button size={size} icon="undo" loading={api.busy} onClick={() => decide("undo")}>Undo</Button>}
      {(state === "dismissed" || state === "undone") && <Button size={size} loading={api.busy} onClick={() => decide("reopen")}>Consider it again</Button>}
    </Row>
  );
}
