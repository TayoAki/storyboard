import { aiSeenTotals, getDb, listPersonalExports, listRetention, listRetentionRuns } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { PrivacyHeader } from "@/components/security/Headers";
import { plural } from "@/components/security/words";
import { Card, DateTime, Grid, LinkButton, Section, Stack } from "@/components/ui";
import { currentMember, currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Privacy choices · Inbox app" };

export default async function PrivacyChoicesPage() {
  const session = await currentSession();
  if (!session) return null;
  const member = await currentMember();
  const db = getDb();
  const id = member?.account.id;
  const [retention, runs, ai, exports] = await Promise.all([id ? listRetention(db, id) : [], id ? listRetentionRuns(db, id, 1) : [], id ? aiSeenTotals(db, id) : [], listPersonalExports(db, session.user.id, 1)]);
  const on = retention.filter((kind) => kind.enabled);
  const calls = ai.reduce((sum, row) => sum + row.calls, 0);
  return (
    <>
      <PrivacyHeader title="Privacy choices" description={member ? <>What is kept and who has read it, for <span style={{ overflowWrap: "anywhere" }}>{member.account.email}</span> and for you.</> : "What is kept and who has read it."} actions={<HelpLink article="retention-and-ai-record" />} />
      <Stack gap={6}>
        <Grid min={340}>
          <Card fill title="What the AI has seen" footer={<LinkButton size="sm" href="/privacy-choices/ai">Open the list</LinkButton>}>
            {calls ? <p style={{ margin: 0 }}><strong>{plural(calls, "request")}</strong> to {plural(new Set(ai.map((row) => row.model)).size, "model")} on record. The list names each email.</p> : <p style={{ margin: 0 }}>No email from this mailbox is on record as sent to an AI model.</p>}
          </Card>
          <Card fill title="How long records are kept" footer={<LinkButton size="sm" href="/privacy-choices/retention">Choose</LinkButton>}>
            <p style={{ margin: 0 }}>{on.length ? <>Old records go automatically for {on.map((kind) => kind.title.toLowerCase()).join(", ")}.{runs[0] && <> Last removal: <DateTime value={runs[0].createdAt} dateOnly />.</>}</> : "Everything stays until you delete it. You can have old records removed by themselves."}</p>
          </Card>
          <Card fill title="Your data as a file" footer={<LinkButton size="sm" href="/privacy-choices/export">Make a file</LinkButton>}>
            <p style={{ margin: 0 }}>{exports[0] ? <>You last made one on <DateTime value={exports[0].createdAt} dateOnly />.</> : "Everything the app holds about you and your own mailboxes."}</p>
          </Card>
          <Card fill title="Leave" footer={<LinkButton size="sm" href="/security/account/close">Close your account</LinkButton>}>
            <p style={{ margin: 0 }}>Stops everything at once and deletes it after a waiting period.</p>
          </Card>
        </Grid>
        <Section title="Choices kept elsewhere">
          <ul style={{ margin: 0, paddingLeft: "1.2em", display: "grid", gap: "var(--s-2)" }}>
            <li><a href="/usage">Usage</a>: a daily limit on what is sent to AI models.</li>
            <li><a href="/settings">Settings</a>: delete one mailbox’s records without closing your account.</li>
            <li><a href="/privacy">Privacy page</a>: what the app stores and why, in full.</li>
          </ul>
        </Section>
      </Stack>
    </>
  );
}
