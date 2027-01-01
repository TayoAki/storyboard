import { randomUUID } from "node:crypto";
import { may, refusal } from "@app/core";
import type { Message } from "@app/core";
import { getComposeSettings, getDb, listIdentities, listOutbox, listSignatures, mailReaderFor } from "@app/db";
import type { MailReader } from "@app/mail";
import type { ReactNode } from "react";
import { ReplyingWarning } from "@/components/team/Presence";
import { HelpLink } from "@/components/help/HelpLink";
import { Answering } from "@/components/compose/Answering";
import { Composer } from "@/components/compose/Composer";
import { forwardPrefill, parseToParam, replyPrefill, safeReturnTo, type ComposeMode } from "@/components/compose/prefill";
import { conversationDomains } from "@/components/compose/server";
import { withSignature } from "@/components/compose/signature";
import { OUTBOX_URL, type ComposerInitial } from "@/components/compose/types";
import { Alert, DateTime, ErrorState, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() || undefined;

const TITLES: Record<ComposeMode, string> = { new: "New email", reply: "Reply", replyAll: "Reply to all", forward: "Forward", draft: "Draft" };

/**
 * Write an email: new, a reply, a reply to all, a forward, or an existing draft.
 *   /mail/compose[?to=address]   ?reply=<messageId>   ?replyAll=<messageId>   ?forward=<messageId>   ?draft=<draftId>
 * plus an optional returnTo=<path on this site> to go back to afterwards.
 * Recipients of a reply come from the message in the mailbox, never from the address bar.
 */
export default async function ComposePage({ searchParams }: { searchParams: Promise<Params> }) {
  const member = await currentMember();
  if (!member) return null;
  const { account } = member;
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  const draftId = one(params.draft);
  const source = draftId ? null : (["reply", "replyAll", "forward"] as const).map((mode) => ({ mode, id: one(params[mode]) })).find((entry) => entry.id);
  const mode: ComposeMode = draftId ? "draft" : (source?.mode ?? "new");
  const actions = <LinkButton href={OUTBOX_URL} icon="send">Outbox</LinkButton>;
  const problem = (title: string, message: string, extra?: ReactNode) => (
    <>
      <PageHeader title={TITLES[mode]} actions={<><HelpLink article="write-and-send" />{actions}</>} />
      <Stack gap={4}>
        <ErrorState title={title} message={message} action={<LinkButton href={returnTo} icon="arrow-left">Back</LinkButton>} />
        {extra}
      </Stack>
    </>
  );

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
  const base = { composerId: randomUUID(), mode, returnTo, undoSeconds, provider: account.provider, identityId: writeAs?.id ?? null,
    identities: identities.map((entry) => ({ id: entry.id, label: entry.name ? `${entry.name} <${entry.email}>` : entry.email, signatureId: entry.signatureId })),
    signatures: signatures.map(({ id, name, body }) => ({ id, name, body })),
  };
  let initial: ComposerInitial;
  let description: string;
  let warning: ReactNode = null;
  let threadId: string | null = null;
  let answering: Message | null = null;

  if (draftId) {
    const draft = await reader.getDraft(draftId).catch(() => null);
    if (!draft) return problem("That draft was not found", "It may have been sent or deleted.", <LinkButton href="/mail/compose" icon="edit">Write a new email</LinkButton>);
    const sends = await listOutbox(db, account.id, { draftId, limit: 20 });
    const live = sends.find((send) => send.status === "queued" || send.status === "sending");
    if (live) {
      return problem(
        live.status === "sending" ? "This email is being sent" : "This email is waiting to be sent",
        live.status === "sending" ? "It can no longer be changed." : "To change it, cancel the send in the outbox first. The draft stays as it is.",
        live.sendAfter && live.status === "queued" ? <p className="ui-muted">It is set to go at <DateTime value={live.sendAfter} />.</p> : null,
      );
    }
    if (sends.some((send) => send.status === "unknown" && (send.resolution === null || send.resolution === "sent"))) {
      warning = (
        <Alert tone="warn" title="This email may already have been sent" actions={<LinkButton size="sm" href={OUTBOX_URL}>Open the outbox</LinkButton>}>
          An earlier attempt to send it was interrupted. It cannot be sent from here until you have said in the outbox what happened.
        </Alert>
      );
    }
    const domains = await conversationDomains(reader, draft.threadId, account.email);
    if (domains) {
      threadId = draft.threadId;
      // A draft the app wrote does not quote the email it answers, so that is shown beside it.
      if (!/^>/m.test(draft.body)) answering = (await reader.getThread(draft.threadId).catch(() => null))?.messages.findLast((message) => !message.isOutbound) ?? null;
    }
    const from = draft.from && identities.find((entry) => entry.email === draft.from!.email && entry.name === (draft.from!.name ?? ""));
    initial = { ...base, identityId: from?.id ?? null, draftId, to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body, threaded: domains !== undefined, threadDomains: domains };
    description = domains ? "A reply you started. It saves as you type." : "An email you started. It saves as you type.";
  } else if (source?.id) {
    const message = await reader.getMessage(source.id).catch(() => null);
    if (!message) return problem("That email was not found", "It may have been deleted, or it belongs to another mailbox.");
    if (source.mode === "forward") {
      const prefill = forwardPrefill(message);
      initial = { ...base, draftId: null, ...prefill, body: signed(prefill.body), threaded: false, ...(message.attachments?.length ? { bring: { messageId: message.id, files: message.attachments.map(({ id, name, size }) => ({ id, name, size })) } } : {}) };
      description = `Forwarding “${message.subject || "(no subject)"}” from ${message.from.name ?? message.from.email}.`;
    } else {
      threadId = message.threadId;
      const prefill = replyPrefill(message, account.email, source.mode === "replyAll");
      const domains = await conversationDomains(reader, message.threadId, account.email);
      initial = { ...base, draftId: null, ...prefill, body: signed(prefill.body), threaded: true, threadDomains: domains ?? [] };
      description = `${message.isOutbound ? "Following up on your email" : `Answering ${message.from.name ?? message.from.email}`}: “${message.subject || "(no subject)"}”.`;
      if (prefill.to.length === 0) warning = <Alert tone="warn" title="Nobody to reply to">The original has no usable sender address. Add a recipient yourself.</Alert>;
    }
  } else {
    initial = { ...base, draftId: null, to: parseToParam(params.to), cc: [], subject: "", body: signatures.length > 0 ? signed("") : "", threaded: false };
    description = "It is saved to Drafts as you type, once it has a recipient.";
  }

  return (
    <>
      <PageHeader title={TITLES[mode]} description={description} actions={actions} />
      <Stack gap={4}>
        {warning}
        {threadId && <ReplyingWarning threadId={threadId} />}
        {answering && <Answering message={answering} />}
        <Composer key={`${mode}:${draftId ?? source?.id ?? "new"}`} initial={initial} />
      </Stack>
    </>
  );
}
