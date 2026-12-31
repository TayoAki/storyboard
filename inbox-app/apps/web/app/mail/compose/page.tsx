import { randomUUID } from "node:crypto";
import { getComposeSettings, getDb, listOutbox, mailReaderFor } from "@app/db";
import type { MailReader } from "@app/mail";
import type { ReactNode } from "react";
import { ReplyingWarning } from "@/components/team/Presence";
import { HelpLink } from "@/components/help/HelpLink";
import { Composer } from "@/components/compose/Composer";
import { forwardPrefill, parseToParam, replyPrefill, safeReturnTo, type ComposeMode } from "@/components/compose/prefill";
import { conversationDomains } from "@/components/compose/server";
import { OUTBOX_URL, type ComposerInitial } from "@/components/compose/types";
import { Alert, DateTime, ErrorState, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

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
  const account = await currentAccount();
  if (!account) return null;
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

  const db = getDb();
  let reader: MailReader;
  try {
    reader = mailReaderFor(db, account);
  } catch {
    return problem("The mailbox is not connected", "This account's mailbox cannot be read right now, so an email cannot be written here.");
  }
  const { undoSeconds } = await getComposeSettings(db, account.id);
  const base = { composerId: randomUUID(), mode, returnTo, undoSeconds, provider: account.provider };
  let initial: ComposerInitial;
  let description: string;
  let warning: ReactNode = null;
  let threadId: string | null = null;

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
    if (domains) threadId = draft.threadId;
    initial = { ...base, draftId, to: draft.to, cc: draft.cc, subject: draft.subject, body: draft.body, threaded: domains !== undefined, threadDomains: domains };
    description = domains ? "A reply you started. It saves as you type." : "An email you started. It saves as you type.";
  } else if (source?.id) {
    const message = await reader.getMessage(source.id).catch(() => null);
    if (!message) return problem("That email was not found", "It may have been deleted, or it belongs to another mailbox.");
    if (source.mode === "forward") {
      initial = { ...base, draftId: null, ...forwardPrefill(message), threaded: false };
      description = `Forwarding “${message.subject || "(no subject)"}” from ${message.from.name ?? message.from.email}.`;
    } else {
      threadId = message.threadId;
      const prefill = replyPrefill(message, account.email, source.mode === "replyAll");
      const domains = await conversationDomains(reader, message.threadId, account.email);
      initial = { ...base, draftId: null, ...prefill, threaded: true, threadDomains: domains ?? [] };
      description = `${message.isOutbound ? "Following up on your email" : `Answering ${message.from.name ?? message.from.email}`}: “${message.subject || "(no subject)"}”.`;
      if (prefill.to.length === 0) warning = <Alert tone="warn" title="Nobody to reply to">The original has no usable sender address. Add a recipient yourself.</Alert>;
    }
  } else {
    initial = { ...base, draftId: null, to: parseToParam(params.to), cc: [], subject: "", body: "", threaded: false };
    description = "It is saved to Drafts as you type, once it has a recipient.";
  }

  return (
    <>
      <PageHeader title={TITLES[mode]} description={description} actions={actions} />
      <Stack gap={4}>
        {warning}
        {threadId && <ReplyingWarning threadId={threadId} />}
        <Composer key={`${mode}:${draftId ?? source?.id ?? "new"}`} initial={initial} />
      </Stack>
    </>
  );
}
