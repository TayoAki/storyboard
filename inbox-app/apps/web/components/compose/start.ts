import { randomUUID } from "node:crypto";
import { may, refusal, type Message } from "@app/core";
import { getComposeSettings, getDb, listIdentities, listOutbox, listSignatures, mailReaderFor } from "@app/db";
import type { MailReader } from "@app/mail";
import type { MailboxMember } from "@/lib/account";
import { forwardPrefill, parseToParam, replyPrefill, type ComposeMode } from "./prefill";
import { conversationDomains } from "./server";
import { withSignature } from "./signature";
import type { ComposerInitial } from "./types";

const ONES = ["reply", "replyAll", "forward"] as const;
export type ComposeSource = { draft?: string; reply?: string; replyAll?: string; forward?: string; to?: string | string[] };
export type ComposeProblem = { title: string; message: string; /** What the writing page offers besides going back. */ offer?: "write"; /** When an email already on its way leaves. */ leavesAt?: Date };
export type ComposeWarning = { title: string; text: string; outbox?: boolean };
export type ComposeStart = {
  mode: ComposeMode;
  initial: ComposerInitial;
  description: string;
  warning: ComposeWarning | null;
  threadId: string | null;
  /** The email an opened draft answers, when the draft does not quote it. */
  answering: Message | null;
};

/** What is being written, from what was asked for: a draft before a reply, a reply before a new email. */
export const composeMode = (source: ComposeSource): ComposeMode => (source.draft ? "draft" : (ONES.find((mode) => source[mode]) ?? "new"));

/**
 * Everything the editor starts with: a new email, a reply, a forward, or a
 * draft opened again. Used by the writing page and by a reply written inside
 * the open conversation. Recipients of a reply come from the message in the
 * mailbox, never from the address bar.
 */
export async function startCompose(member: MailboxMember, source: ComposeSource, returnTo: string): Promise<{ problem: ComposeProblem } | { problem: null; start: ComposeStart }> {
  const { account } = member;
  const mode = composeMode(source);
  const problem = (title: string, message: string, more: Partial<ComposeProblem> = {}) => ({ problem: { title, message, ...more } });
  if (!may(member.actor, "act")) return problem("You cannot write from this mailbox", refusal(member.actor, "act"));
  const db = getDb();
  let reader: MailReader;
  try {
    reader = mailReaderFor(db, account);
  } catch {
    return problem("The mailbox is not connected", "This account's mailbox cannot be read right now, so an email cannot be written here.");
  }
  const [{ undoSeconds }, identities, signatures] = await Promise.all([getComposeSettings(db, account.id), listIdentities(db, account.id), listSignatures(db, account.id)]);
  const writeAs = identities.find((entry) => entry.isDefault) ?? null;
  /** The text to start with, under the signature the user chose for this kind of email. */
  const signed = (body: string) => withSignature(body, (signatures.find((entry) => entry.id === writeAs?.signatureId) ?? signatures.find((entry) => (mode === "new" ? entry.forNew : entry.forReplies)))?.body ?? null);
  const base = {
    composerId: randomUUID(), mode, returnTo, undoSeconds, provider: account.provider, identityId: writeAs?.id ?? null,
    identities: identities.map((entry) => ({ id: entry.id, label: entry.name ? `${entry.name} <${entry.email}>` : entry.email, signatureId: entry.signatureId })),
    signatures: signatures.map(({ id, name, body }) => ({ id, name, body })),
  };
  const start = (initial: ComposerInitial, description: string, more: Partial<ComposeStart> = {}) => ({ problem: null, start: { mode, initial, description, warning: null, threadId: null, answering: null, ...more } });

  if (source.draft) {
    const draft = await reader.getDraft(source.draft).catch(() => null);
    if (!draft) return problem("That draft was not found", "It may have been sent or deleted.", { offer: "write" });
    const sends = await listOutbox(db, account.id, { draftId: source.draft, limit: 20 });
    const live = sends.find((send) => send.status === "queued" || send.status === "sending");
    if (live) {
      return problem(
        live.status === "sending" ? "This email is being sent" : "This email is waiting to be sent",
        live.status === "sending" ? "It can no longer be changed." : "To change it, cancel the send in the outbox first. The draft stays as it is.",
        live.sendAfter && live.status === "queued" ? { leavesAt: live.sendAfter } : {},
      );
    }
    const unsure = sends.some((send) => send.status === "unknown" && (send.resolution === null || send.resolution === "sent"));
    const domains = await conversationDomains(reader, draft.threadId, account.email);
    // A draft the app wrote does not quote the email it answers, so that is shown beside it.
    const alone = domains && !/^>/m.test(draft.body);
    const from = draft.from && identities.find((entry) => entry.email === draft.from!.email && entry.name === (draft.from!.name ?? ""));
    return start(
      { ...base, identityId: from?.id ?? null, draftId: source.draft, to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body, threaded: domains !== undefined, threadDomains: domains },
      domains ? "A reply you started. It saves as you type." : "An email you started. It saves as you type.",
      {
        threadId: domains ? (draft.threadId ?? null) : null,
        answering: alone ? ((await reader.getThread(draft.threadId!).catch(() => null))?.messages.findLast((message) => !message.isOutbound) ?? null) : null,
        warning: unsure ? { title: "This email may already have been sent", text: "An earlier attempt to send it was interrupted. It cannot be sent from here until you have said in the outbox what happened.", outbox: true } : null,
      },
    );
  }

  const kind = ONES.find((entry) => source[entry]);
  if (!kind) {
    return start({ ...base, draftId: null, to: parseToParam(source.to), cc: [], subject: "", body: signatures.length > 0 ? signed("") : "", threaded: false }, "It is saved to Drafts as you type, once it has a recipient.");
  }
  const message = await reader.getMessage(source[kind]!).catch(() => null);
  if (!message) return problem("That email was not found", "It may have been deleted, or it belongs to another mailbox.");
  const who = message.from.name ?? message.from.email;
  const what = `“${message.subject || "(no subject)"}”`;
  if (kind === "forward") {
    const prefill = forwardPrefill(message);
    const files = message.attachments?.length ? { bring: { messageId: message.id, files: message.attachments.map(({ id, name, size }) => ({ id, name, size })) } } : {};
    return start({ ...base, draftId: null, ...prefill, body: signed(prefill.body), threaded: false, ...files }, `Forwarding ${what} from ${who}.`);
  }
  const prefill = replyPrefill(message, account.email, kind === "replyAll");
  const domains = await conversationDomains(reader, message.threadId, account.email);
  return start(
    { ...base, draftId: null, ...prefill, body: signed(prefill.body), threaded: true, threadDomains: domains ?? [] },
    `${message.isOutbound ? "Following up on your email" : `Answering ${who}`}: ${what}.`,
    { threadId: message.threadId, warning: prefill.to.length === 0 ? { title: "Nobody to reply to", text: "The original has no usable sender address. Add a recipient yourself." } : null },
  );
}
