import { parseRule, splitList, type RulePayload } from "../../lib/rule-schema";

/** The rule as the builder edits it: one flat object, lists as lists. */
export type RuleDraft = {
  name: string;
  enabled: boolean;
  kind: "standard" | "lead_source";
  instructions: string;
  from: string[];
  to: string[];
  subject: string[];
  body: string[];
  matchMode: "all" | "any";
  trustLevel: "suggest" | "auto_reversible" | "auto_all";
  labels: string[];
  markRead: boolean;
  star: boolean;
  archive: boolean;
  draftReply: boolean;
  draftGuidance: string;
  reply: boolean;
  replyBody: string;
  forward: boolean;
  forwardTo: string;
  trustedSenders: string[];
  templateSubject: string;
  templateBody: string;
  dailyCap: number;
};

/** A saved rule, as the API and the database return it. */
export type SavedRule = {
  name: string;
  enabled: boolean;
  kind: "standard" | "lead_source";
  instructions?: string | null;
  conditions: { from?: string; to?: string; subject?: string; body?: string };
  matchMode: "all" | "any";
  trustLevel: "suggest" | "auto_reversible" | "auto_all";
  actions: { type: string; params?: Record<string, string> }[];
  leadSource?: { trustedSenders: string[]; template: { subject: string; body: string }; dailyCap: number } | null;
};

/** A new rule starts by asking first, so it cannot act before the user has seen it work. */
export function emptyDraft(): RuleDraft {
  return {
    name: "", enabled: true, kind: "standard", instructions: "", from: [], to: [], subject: [], body: [], matchMode: "all",
    trustLevel: "suggest", labels: [], markRead: false, star: false, archive: false, draftReply: false, draftGuidance: "",
    reply: false, replyBody: "", forward: false, forwardTo: "", trustedSenders: [],
    templateSubject: "Thanks for getting in touch, {{first_name}}",
    templateBody: "Hi {{first_name}},\n\nThanks for reaching out. I will be in touch shortly.",
    dailyCap: 20,
  };
}

export function draftFromRule(rule: SavedRule): RuleDraft {
  const find = (type: string) => rule.actions.find((action) => action.type === type);
  const base = emptyDraft();
  return {
    ...base,
    name: rule.name,
    enabled: rule.enabled,
    kind: rule.kind,
    instructions: rule.instructions ?? "",
    from: splitList(rule.conditions.from),
    to: splitList(rule.conditions.to),
    subject: splitList(rule.conditions.subject),
    body: splitList(rule.conditions.body),
    matchMode: rule.matchMode,
    trustLevel: rule.trustLevel,
    labels: rule.actions.filter((action) => action.type === "label").map((action) => action.params?.label ?? "").filter(Boolean),
    markRead: Boolean(find("mark_read")),
    star: Boolean(find("star")),
    archive: Boolean(find("archive")),
    draftReply: Boolean(find("draft_reply")),
    draftGuidance: find("draft_reply")?.params?.guidance ?? "",
    reply: Boolean(find("reply")),
    replyBody: find("reply")?.params?.body ?? "",
    forward: Boolean(find("forward")),
    forwardTo: find("forward")?.params?.to ?? "",
    trustedSenders: rule.leadSource?.trustedSenders ?? [],
    templateSubject: rule.leadSource?.template.subject ?? base.templateSubject,
    templateBody: rule.leadSource?.template.body ?? base.templateBody,
    dailyCap: rule.leadSource?.dailyCap ?? base.dailyCap,
  };
}

/** Actions always run in this order: label, mark read, star, archive, then anything that writes or sends. */
export function payloadFromDraft(draft: RuleDraft): RulePayload {
  const lead = draft.kind === "lead_source";
  const actions: NonNullable<RulePayload["actions"]> = draft.labels.map((label) => ({ type: "label" as const, params: { label } }));
  if (draft.markRead) actions.push({ type: "mark_read" });
  if (draft.star) actions.push({ type: "star" });
  if (draft.archive) actions.push({ type: "archive" });
  if (draft.draftReply) actions.push(draft.draftGuidance.trim() ? { type: "draft_reply", params: { guidance: draft.draftGuidance } } : { type: "draft_reply" });
  if (draft.reply) actions.push({ type: "reply", params: { body: draft.replyBody } });
  if (draft.forward) actions.push({ type: "forward", params: { to: draft.forwardTo.trim() } });

  const join = (list: string[]) => (list.length ? list.join(", ") : undefined);
  return {
    name: draft.name,
    enabled: draft.enabled,
    kind: draft.kind,
    instructions: draft.instructions.trim() || null,
    conditions: lead ? {} : { from: join(draft.from), to: join(draft.to), subject: join(draft.subject), body: join(draft.body) },
    matchMode: draft.matchMode,
    trustLevel: draft.trustLevel,
    actions,
    leadSource: lead
      ? { trustedSenders: draft.trustedSenders, template: { subject: draft.templateSubject, body: draft.templateBody }, dailyCap: draft.dailyCap }
      : null,
  };
}

/**
 * Field keys the builder shows errors under. An issue on an action is filed
 * under the action's type ("action.forward"), since the builder has one
 * control per action type; everything else keeps its path ("name",
 * "conditions.from", "leadSource.template.body").
 */
export function fieldErrors(payload: RulePayload, issues: { path: string; message: string }[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const match = issue.path.match(/^actions\.(\d+)/);
    const key = match ? `action.${payload.actions?.[Number(match[1])]?.type ?? "unknown"}` : issue.path || "form";
    errors[key] ??= issue.message;
  }
  return errors;
}

export function validateDraft(draft: RuleDraft): Record<string, string> {
  const payload = payloadFromDraft(draft);
  const result = parseRule(payload);
  return result.ok ? {} : fieldErrors(payload, result.issues);
}
