import { getDb, listMailboxes, listPersonalExports } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { PrivacyHeader } from "@/components/security/Headers";
import { ExportButton } from "@/components/security/Personal";
import { Alert, Card, DateTime, EmptyState, Row, SimpleTable, Stack } from "@/components/ui";
import { currentSession } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your data as a file · Privacy choices · Inbox app" };
const size = (bytes: number) => (bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

export default async function ExportPage() {
  const session = await currentSession();
  if (!session) return null;
  const db = getDb();
  const [mailboxes, made] = await Promise.all([listMailboxes(db, session.user.id), listPersonalExports(db, session.user.id)]);
  const own = mailboxes.filter((mailbox) => mailbox.role === "owner");
  const shared = mailboxes.filter((mailbox) => mailbox.role !== "owner");
  return (
    <>
      <PrivacyHeader title="Your data as a file" description="Everything the app holds about you, in one JSON file." actions={<HelpLink article="export-and-delete" />} />
      <Stack gap={5}>
        <Card title="What is in it">
          <Stack gap={4}>
            <ul style={{ margin: 0, paddingLeft: "1.2em", display: "grid", gap: "var(--s-2)" }}>
              <li>Your sign-in details, devices, sign-ins and account log.</li>
              <li>{own.length ? <>Every record of {own.length === 1 ? "the mailbox" : `the ${own.length} mailboxes`} you own: <span style={{ overflowWrap: "anywhere" }}>{own.map((mailbox) => mailbox.email).join(", ")}</span>.</> : "You own no mailbox, so no mailbox records."}</li>
              {shared.length > 0 && <li>Not the mailboxes others share with you (<span style={{ overflowWrap: "anywhere" }}>{shared.map((mailbox) => mailbox.email).join(", ")}</span>). Their owners can export those.</li>}
              <li>Keys and passwords are left out.</li>
            </ul>
            <Alert tone="warn">The file has senders, subjects and replies in plain text. The app keeps no copy of it.</Alert>
            <Row><ExportButton /></Row>
          </Stack>
        </Card>
        <Card flush title="Files you made">
          {made.length === 0 ? <EmptyState compact icon="download" title="None yet" /> : (
            <SimpleTable caption="Files you made" columns={[{ header: "When" }, { header: "Mailboxes" }, { header: "Records", align: "right" }, { header: "Size", align: "right" }]} rows={made.map((entry) => ({ key: entry.id, cells: [<DateTime key="at" value={entry.createdAt} />, <span key="box" style={{ overflowWrap: "anywhere" }}>{entry.mailboxes.join(", ") || "None"}</span>, entry.rows.toLocaleString("en"), size(entry.bytes)] }))} />
          )}
        </Card>
      </Stack>
    </>
  );
}
