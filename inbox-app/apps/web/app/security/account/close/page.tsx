import { CLOSURE_DAYS, countStopped, getDb, listAccountEvents, planClosure } from "@app/db";
import Link from "next/link";
import { PaidNote } from "@/components/billing/PaidNote";
import { HelpLink } from "@/components/help/HelpLink";
import { SecurityHeader } from "@/components/security/Headers";
import { CloseAccountForm } from "@/components/security/Personal";
import { plural } from "@/components/security/words";
import { Alert, Badge, Card, DateTime, LinkButton, Row, SimpleTable, Stack } from "@/components/ui";
import { currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Close your account · Inbox app" };

const WHAT = {
  delete: { tone: "bad", label: "Deleted", about: "Rules, log and settings go. The emails stay at your mail provider." },
  leave: { tone: "neutral", label: "You leave", about: "It stays with its owner. Your comments stay, without your name." },
  blocked: { tone: "warn", label: "In the way", about: "" },
} as const;

export default async function ClosePage() {
  const session = await currentSession();
  if (!session) return null;
  const db = getDb();
  const plan = await planClosure(db, session.user.id);
  const own = plan.filter((mailbox) => mailbox.outcome === "delete");
  const blocked = plan.filter((mailbox) => mailbox.outcome === "blocked");
  const [stops, cancelled] = await Promise.all([countStopped(db, own.map((mailbox) => mailbox.id)), listAccountEvents(db, session.user.id, { kind: "closure_cancelled", limit: 1 })]);
  const stopping = [
    stops.sends && plural(stops.sends, "email waiting to be sent", "emails waiting to be sent"), stops.actions && plural(stops.actions, "waiting action"),
    stops.keys && plural(stops.keys, "API key"), stops.channels && plural(stops.channels, "channel"), stops.webhooks && plural(stops.webhooks, "webhook"),
  ].filter(Boolean);
  const last = cancelled.rows[0];
  const justCancelled = last && last.at.getTime() >= session.createdAt.getTime() - 60_000 ? last : null;
  return (
    <>
      <SecurityHeader title="Close your account" description={`Everything stops at once and is deleted after ${CLOSURE_DAYS} days.`} actions={<><HelpLink article="close-your-account" /><LinkButton href="/privacy-choices/export" icon="download">Get your data first</LinkButton></>} />
      <Stack gap={5}>
        {justCancelled && (
          <Alert tone="good" title="Your account is open again" actions={<LinkButton size="sm" href="/scheduled">Check what was scheduled</LinkButton>}>
            Signing in cancelled the closing on <DateTime value={justCancelled.at} />. Rules run again on new mail. Emails that were waiting to be sent stay cancelled, API keys stay revoked, and mail that came in meanwhile was not handled.
          </Alert>
        )}
        <Card flush title="Your mailboxes">
          <SimpleTable caption="What happens to each mailbox" empty="You have no mailbox here." columns={[{ header: "Mailbox" }, { header: "What happens" }]} rows={plan.map((mailbox) => ({
            key: mailbox.id,
            cells: [
              <strong key="box" style={{ overflowWrap: "anywhere" }}>{mailbox.email}</strong>,
              <div key="what"><Badge tone={WHAT[mailbox.outcome].tone}>{WHAT[mailbox.outcome].label}</Badge> {mailbox.outcome === "blocked" ? `You own it and ${mailbox.others === 1 ? "one other person uses" : `${mailbox.others} other people use`} it.` : mailbox.outcome === "delete" && mailbox.provider === "sandbox" ? "Everything goes, its emails too: this test mailbox exists only here." : WHAT[mailbox.outcome].about}</div>,
            ],
          }))} />
        </Card>
        <PaidNote userId={session.user.id} when="close" />
        {blocked.length > 0 ? (
          <Alert tone="warn" title="Hand over what others use first" actions={<Row><LinkButton size="sm" variant="primary" href="/team/transfer">Hand over a mailbox</LinkButton><LinkButton size="sm" href="/accounts">Remove one</LinkButton></Row>}>
            Closing your account would delete {blocked.length === 1 ? blocked[0]!.email : plural(blocked.length, "mailbox", "mailboxes")} for everyone who uses it, so it is not possible yet. The hand-over screen works on the mailbox you have open; switch to the right one first.
          </Alert>
        ) : (
          <Card title="Close it" tone="bad">
            <Stack gap={4}>
              <ul style={{ margin: 0, paddingLeft: "1.2em", display: "grid", gap: "var(--s-2)" }}>
                <li><strong>Now:</strong> you are signed out everywhere, and no rule runs in your own mailboxes.{stops.booking_pages > 0 && " Your booking page is taken offline."}{stops.sequences > 0 && " Your follow-up sequences are paused, and stay so until somebody switches them on."}{stopping.length > 0 && <> These stop for good: {stopping.join(", ")}.</>}</li>
                <li><strong>For {CLOSURE_DAYS} days:</strong> nothing is deleted. Sign in and the closing is cancelled. What was stopped stays stopped.</li>
                {stops.bookings > 0 && <li><strong>Guests:</strong> {plural(stops.bookings, "booked meeting")} still ahead. The app tells nobody that you are leaving. <Link href="/calendar/booking/bookings">Cancel them yourself</Link> first if they will not take place.</li>}
                <li><strong>After that:</strong> your sign-in, your own mailboxes here and every record about you are deleted. Nobody can undo it.</li>
              </ul>
              <CloseAccountForm email={session.user.email} days={CLOSURE_DAYS} />
            </Stack>
          </Card>
        )}
      </Stack>
    </>
  );
}
