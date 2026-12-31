import type { RuleLike } from "./summary";

export type TrustLevel = "suggest" | "auto_reversible" | "auto_all";
export type TrustExplanation = {
  level: TrustLevel;
  title: string;
  blurb: string;
  /** What happens with no one looking. */
  runs: string[];
  /** What goes to the review queue until approved. */
  waits: string[];
};

const REVERSIBLE: Record<string, (params: Record<string, string>) => string> = {
  label: (params) => `Add the label “${params.label || "…"}”`,
  mark_read: () => "Mark the email read",
  star: () => "Star the email",
  archive: () => "Archive the email",
  draft_reply: () => "Save a draft reply in your drafts (the app never sends a draft)",
};

/**
 * Says, for this rule's own actions, what each trust level lets run and what
 * waits. It describes packages/core/src/policy.ts and must be kept in step with
 * it; apps/worker/test/rules.test.ts checks the two agree.
 */
export function explainTrust(rule: RuleLike): TrustExplanation[] {
  const actions = rule.actions ?? [];
  const lead = rule.kind === "lead_source";
  const usesAi = Boolean(rule.instructions?.trim());
  const cap = rule.leadSource?.dailyCap ?? 0;

  const reversible = actions.filter((action) => action.type in REVERSIBLE).map((action) => REVERSIBLE[action.type]!(action.params ?? {}));
  const reply = actions.some((action) => action.type === "reply");
  const forward = actions.find((action) => action.type === "forward");
  const forwardTo = forward?.params?.to || "the address you set";

  const sending = [lead && "Email the lead your template", reply && "Send your fixed reply", forward && `Forward the email to ${forwardTo}`].filter(Boolean) as string[];
  const unsure = usesAi && reversible.length ? ["Everything, when the AI picked this rule but was not confident"] : [];

  const autoSend = [
    lead && `Email the lead your template, but only when the notification is from a trusted sender that passed the authenticity check, and fewer than ${cap} lead emails went out today`,
    reply && "Send your fixed reply, but only when the email matched a fixed condition or a learned pattern (not the AI) and the sender passed the authenticity check",
    forward && `Forward the email to ${forwardTo}, but only when it matched a fixed condition or a learned pattern (not the AI)`,
  ].filter(Boolean) as string[];
  const stillWaits = [
    lead && "A lead email when the lead was found by the AI or a learned pattern, the sender failed the authenticity check, or the daily cap is reached",
    reply && "Your fixed reply when the AI picked this rule, or the sender failed the authenticity check",
    forward && "The forward when the AI picked this rule",
  ].filter(Boolean) as string[];

  return [
    {
      level: "suggest",
      title: "Ask me first",
      blurb: "The rule only proposes. Best for a new rule until you have seen it get a few emails right.",
      runs: [],
      waits: [...reversible, ...sending],
    },
    {
      level: "auto_reversible",
      title: "Do what can be undone; ask before sending",
      blurb: "Tidying happens on its own and every step has an Undo. Nothing is ever sent without you.",
      runs: reversible,
      waits: [...sending, ...unsure],
    },
    {
      level: "auto_all",
      title: "Also send on its own when the safety checks pass",
      blurb: sending.length
        ? "Sent email cannot be undone, so sending is only automatic in the narrow cases listed. A lead who was already emailed is skipped, never emailed twice."
        : "This rule sends nothing, so this works the same as the level above.",
      runs: [...reversible, ...autoSend],
      waits: [...stillWaits, ...unsure],
    },
  ];
}
