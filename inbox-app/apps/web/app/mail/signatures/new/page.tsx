import { getDb, listSignatures } from "@app/db";
import { SignatureForm } from "@/components/mail/SignatureForm";
import { FormFor } from "@/components/mail/Rights";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add a signature · Inbox app" };

export default async function NewSignaturePage() {
  const account = await currentAccount();
  if (!account) return null;
  const first = (await listSignatures(getDb(), account.id)).length === 0;
  return (
    <>
      <PageHeader eyebrow="Signatures" title="Add a signature" />
      <FormFor need="mailbox"><SignatureForm start={{ name: "", body: "", forNew: first, forReplies: first }} /></FormFor>
    </>
  );
}
