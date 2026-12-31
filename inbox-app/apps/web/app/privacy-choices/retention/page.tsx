import { may } from "@app/core";
import { getDb, listRetention, listRetentionRuns, UNDO_DAYS } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { PrivacyHeader } from "@/components/security/Headers";
import { RetentionCard } from "@/components/security/Retention";
import { Alert, EmptyState, LinkButton, Stack } from "@/components/ui";
import { currentMember } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "How long to keep · Privacy choices · Inbox app" };

export default async function RetentionPage() {
  const member = await currentMember();
  const header = <PrivacyHeader title="How long to keep" description="The app’s own records, by kind. All of this is off until you turn it on." actions={<HelpLink article="retention-and-ai-record" />} />;
  if (!member) return <>{header}<EmptyState icon="inbox" title="No mailbox yet" action={<LinkButton href="/accounts">Add a mailbox</LinkButton>} /></>;
  const db = getDb();
  const [kinds, runs] = await Promise.all([listRetention(db, member.account.id), listRetentionRuns(db, member.account.id, 50)]);
  const busy = new Set(runs.filter((run) => run.status === "queued" || run.status === "running").map((run) => run.kind));
  const mayChange = may(member.actor, "mailbox");
  return (
    <>
      {header}
      <Stack gap={4}>
        {!mayChange && <Alert tone="info">Only the owner and admins can change how long records are kept.</Alert>}
        <Alert tone="info" title="What always stays">Your emails, whatever you choose here. Also anything still waiting: approvals, scheduled emails, and anything changed in the last {UNDO_DAYS} days, so that Undo keeps working.</Alert>
        {kinds.map((kind) => <RetentionCard key={`${kind.id}-${kind.days}-${kind.enabled}`} mayChange={mayChange} row={{ ...kind, oldest: kind.oldest ? new Date(kind.oldest).toISOString() : null, busy: busy.has(kind.id) }} />)}
      </Stack>
    </>
  );
}
