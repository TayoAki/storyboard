import { currentCompany, getDb, latestConnections, listMailboxes, myCompanies } from "@app/db";
import { redirect } from "next/navigation";
import { HelpLink } from "@/components/help/HelpLink";
import { AddMailbox } from "@/components/accounts/AddMailbox";
import { MailboxList, type MailboxRow } from "@/components/accounts/MailboxList";
import { Alert, EmptyState, LinkButton, PageHeader, Section, Stack } from "@/components/ui";
import { currentSession } from "@/lib/account";
import { sandboxMailboxesEnabled } from "@/lib/auth/policy";
import { composioConfigured } from "@/lib/connect/composio";

export const metadata = { title: "Mailboxes · Inbox app" };
export const dynamic = "force-dynamic";

// What the return from connecting a mailbox means, in plain words.
const CONNECT_NOTES: Record<string, { tone: "good" | "warn" | "bad"; title: string; text: string }> = {
  done: { tone: "good", title: "Mailbox connected", text: "It is now the mailbox in use. New email will be handled by your rules." },
  no_trigger: { tone: "warn", title: "Mailbox connected, but new mail is not arriving yet", text: "The connection works, but the new-mail trigger could not be created. Connect the mailbox again to retry." },
  attempt: { tone: "bad", title: "That connection attempt could not be used", text: "It had expired, was already used, or was started by someone else. Start again from this screen." },
  mismatch: { tone: "bad", title: "The mailbox was not connected", text: "The return did not match the connection that was started here. Nothing was saved." },
  declined: { tone: "warn", title: "The mailbox was not connected", text: "Access was not granted. Nothing was saved." },
  inactive: { tone: "bad", title: "The mailbox was not connected", text: "Composio reports that the connection is not active. Try again." },
  address: { tone: "bad", title: "The mailbox was not connected", text: "Its address could not be read, so nothing was saved. Try again." },
  full: { tone: "warn", title: "The mailbox was not connected", text: "Your company’s plan has no room for another mailbox, or only its owner and admins may add one. See the Company screen." },
  taken: { tone: "bad", title: "The mailbox was not connected", text: "That mailbox is already connected by someone else." },
  provider: { tone: "bad", title: "The mailbox was not connected", text: "Composio could not be reached. Try again in a moment." },
  unavailable: { tone: "bad", title: "Connecting is not set up", text: "This server has no Composio API key." },
};

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await currentSession();
  if (!session) redirect("/login?next=%2Faccounts");
  const db = getDb();
  const [mailboxes, connections, query] = await Promise.all([listMailboxes(db, session.user.id), latestConnections(db, session.user.id), searchParams]);
  const [current, own] = await Promise.all([currentCompany(db, session), myCompanies(db, session.user.id)]);
  // The one in use first: that is where a new mailbox goes unless another is chosen.
  const companies = own.map(({ id, name }) => ({ id, name })).sort((a, b) => Number(b.id === current?.id) - Number(a.id === current?.id));
  const rows: MailboxRow[] = mailboxes.map((mailbox) => {
    const connection = connections[mailbox.id];
    return {
      id: mailbox.id, email: mailbox.email, provider: mailbox.provider, status: mailbox.status, label: mailbox.label, isDefault: mailbox.isDefault,
      delivery: connection ? { type: connection.triggerType, note: connection.error } : null,
    };
  });
  const note = typeof query.connect === "string" ? CONNECT_NOTES[query.connect] : undefined;
  const taken = new Set(mailboxes.map((mailbox) => mailbox.email));
  const [name, domain] = session.user.email.split("@");
  // A free address for the next test mailbox: the person's own, then name+2@, name+3@...
  let suggestion = session.user.email;
  for (let n = 2; taken.has(suggestion); n++) suggestion = `${name}+${n}@${domain}`;

  return (
    <>
      <PageHeader
        title="Mailboxes"
        description="The mailboxes this app works on for you. Switch between them from the menu at the bottom of the sidebar."
        actions={<><HelpLink article="several-mailboxes" /><LinkButton href="/accounts/sessions" icon="shield">Signed-in devices</LinkButton></>}
      />
      <Stack gap={6}>
        {note && <Alert tone={note.tone} title={note.title}>{note.text}</Alert>}
        {rows.length === 0 ? (
          <EmptyState icon="inbox" title="No mailbox yet" description="Add one below. Everything else in the app works on a mailbox." />
        ) : (
          <MailboxList mailboxes={rows} currentId={session.mailbox?.id ?? null} composioReady={composioConfigured()} />
        )}
        <Section title="Add a mailbox" description="You can have several and switch between them. Each has its own rules, activity and settings.">
          <AddMailbox sandbox={sandboxMailboxesEnabled()} composio={composioConfigured()} suggestion={suggestion} companies={companies} />
        </Section>
      </Stack>
    </>
  );
}
