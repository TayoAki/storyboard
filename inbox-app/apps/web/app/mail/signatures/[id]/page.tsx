import { getDb, getSignature } from "@app/db";
import { notFound } from "next/navigation";
import { decodeId } from "@/components/mail/server";
import { SignatureForm } from "@/components/mail/SignatureForm";
import { FormFor } from "@/components/mail/Rights";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Change a signature · Inbox app" };

export default async function SignaturePage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const signature = await getSignature(getDb(), account.id, decodeId((await params).id));
  if (!signature) notFound();
  const { id, name, body, forNew, forReplies } = signature;
  return (
    <>
      <PageHeader eyebrow="Signatures" title={name} />
      <FormFor need="mailbox"><SignatureForm id={id} start={{ name, body, forNew, forReplies }} /></FormFor>
    </>
  );
}
