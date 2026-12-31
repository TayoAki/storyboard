import { actionSentence, cannotBeUndone, fieldFor, isFilled } from "./actions";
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

/** Why a sending action may go out alone, and when it still waits. Any other tier 2 action always waits. */
const SENDING: Record<string, { runs: string; waits: string }> = {
  reply: {
    runs: "but only when the email matched a fixed condition or a learned pattern (not the AI) and the sender passed the authenticity check",
    waits: "when the AI picked this rule (unless auto mode is on) or it was carried on from earlier in the conversation, or the sender failed the authenticity check",
  },
  forward: { runs: "but only when it matched a fixed condition or a learned pattern (not the AI) and the sender passed the authenticity check", waits: "when the AI picked this rule (unless auto mode is on) or it was carried on from earlier in the conversation, or the sender failed the authenticity check" },
};

/**
 * Says, for this rule's own actions, what each trust level lets run and what
 * waits. It describes packages/core/src/policy.ts and must be kept in step with
 * it; apps/web/test/rule-schema.test.ts checks the two agree.
 */
export function explainTrust(rule: RuleLike): TrustExplanation[] {
  const actions = rule.actions ?? [];
  const lead = rule.kind === "lead_source";
  const usesAi = Boolean(rule.instructions?.trim());
  const cap = rule.leadSource?.dailyCap ?? 0;

  const reversible = actions.filter((action) => !cannotBeUndone(action.type)).map(actionSentence);
  const outbound = actions.filter((action) => cannotBeUndone(action.type));
  const sending = [...(lead ? ["Email the lead your template"] : []), ...outbound.map(actionSentence)];
  const unsure = usesAi && reversible.length ? ["Everything, when the AI picked this rule but was not confident"] : [];

  const noUndo = actions.some((action) => fieldFor(action.type).noUndo);

  /** Text the AI wrote never leaves without a person, whatever the rule allows. */
  const mayRun = (action: (typeof outbound)[number]) => Boolean(SENDING[action.type]) && !isFilled(action);

  const autoSend = [
    ...(lead ? [`Email the lead your template, but only when the notification is from a trusted sender that passed the authenticity check, and fewer than ${cap} lead emails went out today`] : []),
    ...outbound.flatMap((action) => (mayRun(action) ? [`${actionSentence(action)}, ${SENDING[action.type]!.runs}`] : [])),
  ];
  const stillWaits = [
    ...(lead ? ["A lead email when the lead was found by the AI or a learned pattern (with auto mode on, a lead who wrote in directly does not wait), the sender failed the authenticity check, or the daily cap is reached"] : []),
    ...outbound.map((action) => (mayRun(action) ? `${actionSentence(action)}, ${SENDING[action.type]!.waits}` : `${actionSentence(action)}, always${isFilled(action) ? ", because the AI writes part of it" : ""}`)),
  ];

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
      blurb: `Tidying happens on its own and ${noUndo ? "can be undone, except that a notification to you cannot be taken back" : "every step has an Undo"}. No email is ever sent without you.`,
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

/** What a delay changes about approval, or null when nothing in the rule waits. */
export function delayNote(rule: RuleLike): string | null {
  const delayed = (rule.actions ?? []).filter((action) => action.delayMinutes);
  if (!delayed.length) return null;
  const looks = delayed.some((action) => action.cancelIf?.length) ? " What you did with the email is checked in your mailbox just before it runs; if that cannot be checked, it does not run." : "";
  return `Trust is decided when the email arrives, and the wait comes after. Anything that needs your approval starts its wait when you approve it.${looks}`;
}
