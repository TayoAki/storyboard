import { getDb, listColdAllowed } from "@app/db";
import Link from "next/link";
import { AllowedList } from "@/components/cold-email/AllowedList";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ColdAllowedPage() {
  const account = await currentAccount();
  if (!account) return null;
  return (
    <>
      <PageHeader eyebrow={<Link href="/cold-email">Cold email</Link>} title="Never judged" description="The filter leaves these senders alone, whatever they write." />
      <AllowedList allowed={await listColdAllowed(getDb(), account.id)} />
    </>
  );
}
