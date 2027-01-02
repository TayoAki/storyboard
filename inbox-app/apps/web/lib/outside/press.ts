import {
  asRuleActor, createRuleDraft, createTask, decideToolCall, getComposerSave, getMailboxBatch, getToolCall, managedRule, requestCleanupScan, requestMailboxOps, saveComposerDraft, setRuleEnabled,
  type Actor, type Db, type MailAccount, type MailboxOp,
} from "@app/db";
import { randomUUID } from "node:crypto";
import { emailFor } from "@/app/api/tasks/shared";
import { overDailyLimit } from "@/app/api/assistant/shared";
import { accessProblem, type RouteNeed } from "@/lib/auth/access";
import { CHANGE_WORDS, type CompanionCard } from "@/lib/companion/cards";
import { caption } from "@/lib/mail/caption";

/**
 * A press on a card in Slack, Telegram or Teams. It does what the same press in the app does
 * (components/companion/Cards.tsx), through the same functions, and asks for
 * the same rights: there is no second way to do anything.
 */
const NEEDS: Partial<Record<CompanionCard["kind"], RouteNeed>> = { mail: "act", task: "act", email: "act", cleanup: "act", rule: "act", switch: "rules", app: "send" };
export type Place = "slack" | "telegram" | "teams";
export const PLACE_NAME: Record<Place, string> = { slack: "Slack", telegram: "Telegram", teams: "Microsoft Teams" };
export type Pressed = { ok: true; text: string; path?: string; link?: string } | { ok: false; error: string };

async function until<T>(seconds: number, look: () => Promise<T | null>): Promise<T | null> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 400))) {
    const found = await look();
    if (found !== null) return found;
  }
  return null;
}

export async function pressCard(db: Db, { account, actor }: { account: MailAccount; actor: Actor }, card: CompanionCard, place: Place): Promise<Pressed> {
  const need = NEEDS[card.kind];
  if (!need) return { ok: false, error: "This is done in the app." };
  const problem = accessProblem(actor, need);
  if (problem) return { ok: false, error: problem };
  switch (card.kind) {
    case "mail": {
      const ids = card.threads.map((thread) => thread.id);
      const ops = ids.map((threadId) => ({ op: card.action, threadId, ...(card.label ? { label: card.label } : {}) }) as MailboxOp);
      const asked = await requestMailboxOps(db, { accountId: account.id, ops, label: caption(card.action, ids.length, card.label) });
      if (!asked.ok) return asked;
      const batch = await until(25, async () => { const now = await getMailboxBatch(db, account.id, asked.batchId); return now?.status === "done" ? now : null; });
      if (!batch) return { ok: true, text: "Queued. It is taking longer than usual." };
      if (batch.failed && !batch.done) return { ok: false, error: "The mailbox did not accept this change." };
      return { ok: true, text: batch.failed ? `${batch.done} done, ${batch.failed} failed.` : batch.done ? CHANGE_WORDS[card.action].done : "It was like that already.", path: "/mail", link: "Undo it in the app" };
    }
    case "task": {
      const email = card.message ? await emailFor(account, card.message.id) : null;
      const made = await createTask(db, account.id, { title: card.title, notes: card.notes, priority: card.priority, projectId: null, assigneeId: null, dueDay: card.dueDay, dueTime: null, planDay: null, minutes: null, remind: "none", remindDay: null, remindTime: null, repeat: null }, { email, source: "person" });
      return made.ok ? { ok: true, text: "Task added.", path: "/tasks", link: "See tasks" } : made;
    }
    case "email": {
      const { threadId, inReplyToMessageId, to, cc, subject, body } = card;
      const saved = await saveComposerDraft(db, { accountId: account.id, composerId: `${place}-${randomUUID()}`, revision: 1, draft: { threadId, inReplyToMessageId, to, cc, subject, body } });
      if (!saved.ok) return saved;
      const draft = await until(25, async () => { const now = await getComposerSave(db, account.id, saved.batchId); return now?.draftId || now?.status === "failed" ? now : null; });
      if (!draft) return { ok: false, error: "Saving takes longer than usual. Look under Drafts before you try again." };
      return draft.draftId ? { ok: true, text: "Saved as a draft. Nothing is sent until you send it.", path: `/mail/compose?draft=${encodeURIComponent(draft.draftId)}`, link: "Open the draft" } : { ok: false, error: draft.error ?? "The draft could not be saved." };
    }
    case "switch": {
      const managed = managedRule(account.id, card.ruleId);
      if (managed) return { ok: false, error: `The app keeps this rule for you. Change it on the ${managed.screen} screen instead.` };
      const done = await setRuleEnabled(asRuleActor(db, { kind: "assistant", label: actor.name }), account.id, card.ruleId, card.enabled);
      return done ? { ok: true, text: card.enabled ? "Switched on." : "Switched off.", path: "/rules", link: "See rules" } : { ok: false, error: "That rule no longer exists." };
    }
    case "rule": {
      const limited = await overDailyLimit(account.id);
      if (limited) return { ok: false, error: ((await limited.json()) as { error: string }).error };
      const id = await createRuleDraft(db, account.id, { request: card.request });
      return { ok: true, text: "The rule is being written. Look it over before you accept it.", path: `/assistant?draft=${encodeURIComponent(id)}`, link: "Open it" };
    }
    case "cleanup": {
      const scan = await requestCleanupScan(db, { accountId: account.id, criteria: card.criteria, action: card.action });
      return scan.ok ? { ok: true, text: "The preview is ready in a moment. Nothing changes until you start it there.", path: `/cleanup/new?scan=${encodeURIComponent(scan.scanId)}`, link: "Open the preview" } : scan;
    }
    case "app": {
      const sent = await decideToolCall(db, account.id, card.callId, { decision: "approve", digest: card.digest, by: `${actor.email}, in ${PLACE_NAME[place]}` });
      if (!sent.ok) return sent;
      const details = { path: `/tools/calls/${card.callId}`, link: "Details" };
      const call = await until(55, async () => { const now = await getToolCall(db, account.id, card.callId); return now && !["waiting", "approved", "sending"].includes(now.status) ? now : null; });
      if (!call) return { ok: true, text: "Sent. The answer takes longer than usual.", ...details };
      return { ok: true, text: call.status === "done" ? (card.reads ? `${card.connectionName} answered.` : `Done in ${card.connectionName}.`) : `It did not work. ${call.error ?? ""}`.trim(), ...details };
    }
    default: return { ok: false, error: "This is done in the app." };
  }
}
export async function declineCard(db: Db, { account, actor }: { account: MailAccount; actor: Actor }, card: CompanionCard, place: Place): Promise<void> {
  // It was written down to be approved. Said no to, it does not stay waiting.
  if (card.kind === "app" && accessProblem(actor, "send") === null) await decideToolCall(db, account.id, card.callId, { decision: "reject", digest: card.digest, by: `${actor.email}, in ${PLACE_NAME[place]}` });
}
