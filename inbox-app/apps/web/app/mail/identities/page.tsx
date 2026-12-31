import { getDb, listIdentities, listSignatures, mailDetailsFor } from "@app/db";
import { IdentityManager } from "@/components/mail/IdentityManager";
import { SetupNav } from "@/components/mail/MailNav";
import { FormFor } from "@/components/mail/Rights";
import { Alert, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Send as · Inbox app" };

/** The names and addresses to write as. The mail service says which addresses this mailbox may use. */
export default async function IdentitiesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [identities, signatures, allowed] = await Promise.all([
    listIdentities(db, account.id), listSignatures(db, account.id),
    Promise.resolve().then(() => mailDetailsFor(db, account).listSendAs()).catch((cause) => { console.error("[mail] could not read the send-as addresses", cause); return null; }),
  ]);
  return (
    <>
      <PageHeader eyebrow="Mail" title="Send as" description="The name and address people see on emails you write here. Emails that rules send always come from the mailbox’s own address." />
      <SetupNav />
      {account.provider !== "sandbox" && <Alert tone="info" title="Only this mailbox’s own address" style={{ marginBottom: "var(--s-4)" }}>The connection to this mail service cannot set another sender on a draft, so other addresses you may have there are not offered.</Alert>}
      {!allowed && <Alert tone="warn" title="The addresses could not be read" style={{ marginBottom: "var(--s-4)" }}>The mailbox could not be reached just now, so nothing can be added or changed. Try again in a moment.</Alert>}
      <FormFor need="send"><IdentityManager identities={identities} addresses={(allowed ?? []).map((entry) => entry.email)} signatures={signatures.map(({ id, name }) => ({ id, name }))} /></FormFor>
    </>
  );
}
