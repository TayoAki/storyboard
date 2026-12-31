import { companyChoices, fieldValues, getDb } from "@app/db";
import Link from "next/link";
import { PersonForm } from "@/components/people/PersonForm";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function NewPersonPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [companies, fields] = await Promise.all([companyChoices(db, account.id), fieldValues(db, account.id, { type: "contact", id: "" })]);
  return (
    <>
      <PageHeader eyebrow={<Link href="/people">People</Link>} title="Add a person" />
      <PersonForm companies={companies} fields={fields} />
    </>
  );
}
