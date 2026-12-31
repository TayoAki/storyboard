import { getComposeSettings, getDb, listOutbox, mailReaderFor } from "@app/db";
import type { MailReader } from "@app/mail";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { OutboxList } from "@/components/compose/OutboxList";
import type { OutboxRow } from "@/components/compose/types";
import { IfMay } from "@/components/mail/Rights";
import { LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Everything that was sent by hand or is waiting to be: scheduled, sending, sent, cancelled, failed, and "may have been sent". */
export default async function OutboxPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [sends, settings] = await Promise.all([listOutbox(db, account.id, { limit: 100 }), getComposeSettings(db, account.id)]);

  let reader: MailReader | null = null;
  try {
    reader = mailReaderFor(db, account);
  } catch {
    reader = null;
  }
  // For a send that may or may not have gone out, one fact helps the person decide: is the draft still in the mailbox?
  const toCheck = sends.filter((send) => send.status === "unknown" && send.resolution === null).slice(0, 10);
  const stillThere = new Map<string, boolean | null>();
  await Promise.all(toCheck.map(async (send) => stillThere.set(send.id, reader ? await reader.getDraft(send.draftId).then((draft) => draft !== null, () => null) : null)));

  const newestForDraft = new Set<string>();
  const seen = new Set<string>();
  for (const send of sends) {
    if (!seen.has(send.draftId)) newestForDraft.add(send.id);
    seen.add(send.draftId);
  }
  const rows: OutboxRow[] = sends.map((send) => ({
    id: send.id, draftId: send.draftId, status: send.status, to: send.to, cc: send.cc, subject: send.subject, mode: send.mode,
    sendAfter: send.sendAfter?.toISOString() ?? null, createdAt: send.createdAt.toISOString(), finishedAt: send.finishedAt?.toISOString() ?? null,
    error: send.error, resolution: send.resolution, resentAs: send.resentAs,
    draftStillThere: stillThere.get(send.id) ?? null,
    canOpenDraft: newestForDraft.has(send.id) && (send.status === "cancelled" || send.status === "failed" || (send.status === "unknown" && send.resolution === "not_sent_keep")),
  }));
  const moving = rows.some((row) => row.status === "queued" || row.status === "sending");

  return (
    <>
      <AutoRefresh seconds={moving ? 3 : 15} />
      <PageHeader
        title="Outbox"
        description="Emails you sent by hand, and the ones still waiting to go."
        actions={<><HelpLink article="write-and-send" /><IfMay need="act"><LinkButton href="/mail/compose" variant="primary" icon="edit">Write an email</LinkButton></IfMay></>}
      />
      <OutboxList rows={rows} undoSeconds={settings.undoSeconds} sandbox={account.provider === "sandbox"} />
    </>
  );
}
