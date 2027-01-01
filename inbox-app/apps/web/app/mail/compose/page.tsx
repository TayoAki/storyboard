import { ReplyingWarning } from "@/components/team/Presence";
import { HelpLink } from "@/components/help/HelpLink";
import { Answering } from "@/components/compose/Answering";
import { Composer } from "@/components/compose/Composer";
import { safeReturnTo, type ComposeMode } from "@/components/compose/prefill";
import { composeMode, startCompose } from "@/components/compose/start";
import { OUTBOX_URL } from "@/components/compose/types";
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
 */
export default async function ComposePage({ searchParams }: { searchParams: Promise<Params> }) {
  const member = await currentMember();
  if (!member) return null;
  const params = await searchParams;
  const returnTo = safeReturnTo(params.returnTo);
  const source = { draft: one(params.draft), reply: one(params.reply), replyAll: one(params.replyAll), forward: one(params.forward), to: params.to };
  const title = TITLES[composeMode(source)];
  const actions = <LinkButton href={OUTBOX_URL} icon="send">Outbox</LinkButton>;
  const { problem, ...ready } = await startCompose(member, source, returnTo);
  if (problem || !("start" in ready)) {
    return (
      <>
        <PageHeader title={title} actions={<><HelpLink article="write-and-send" />{actions}</>} />
        <Stack gap={4}>
          <ErrorState title={problem!.title} message={problem!.message} action={<LinkButton href={returnTo} icon="arrow-left">Back</LinkButton>} />
          {problem!.leavesAt && <p className="ui-muted">It is set to go at <DateTime value={problem!.leavesAt} />.</p>}
          {problem!.offer && <LinkButton href="/mail/compose" icon="edit">Write a new email</LinkButton>}
        </Stack>
      </>
    );
  }
  const { initial, description, warning, threadId, answering } = ready.start;
  return (
    <>
      <PageHeader title={title} description={description} actions={actions} />
      <Stack gap={4}>
        {warning && <Alert tone="warn" title={warning.title} actions={warning.outbox ? <LinkButton size="sm" href={OUTBOX_URL}>Open the outbox</LinkButton> : undefined}>{warning.text}</Alert>}
        {threadId && <ReplyingWarning threadId={threadId} />}
        {answering && <Answering message={answering} />}
        <Composer key={`${initial.mode}:${source.draft ?? source.reply ?? source.replyAll ?? source.forward ?? "new"}`} initial={initial} />
      </Stack>
    </>
  );
}
