import { VACATION_LIMITS } from "@app/core";
import { getAccountSettings, getDb } from "@app/db";
import { AbsenceForm } from "@/components/mail/AbsenceForm";
import { FormFor } from "@/components/mail/Rights";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up a vacation reply · Inbox app" };

export default async function NewAbsencePage() {
  const account = await currentAccount();
  if (!account) return null;
  const { timezone } = await getAccountSettings(getDb(), account.id);
  return (
    <>
      <PageHeader eyebrow="Vacation reply" title="Set up a vacation reply" />
      <FormFor need="send"><AbsenceForm timezone={timezone} start={{ name: "", firstDay: "", lastDay: "", body: "Hello,\n\nThank you for your email. I am away and will answer when I am back.\n", audience: "known", dailyCap: String(VACATION_LIMITS.capDefault) }} /></FormFor>
    </>
  );
}
