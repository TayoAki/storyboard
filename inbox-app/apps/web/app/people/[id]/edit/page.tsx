import { companyChoices, fieldValues, getDb, getPerson } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { personName } from "@/components/people/format";
import { PersonForm } from "@/components/people/PersonForm";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function EditPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const person = await getPerson(db, account.id, (await params).id);
  if (!person) notFound();
  const [companies, fields] = await Promise.all([companyChoices(db, account.id), fieldValues(db, account.id, { type: "contact", id: person.id })]);
  return (
    <>
      <PageHeader eyebrow={<Link href={`/people/${person.id}`}>{personName(person)}</Link>} title="Edit details" />
      <PersonForm person={person} companies={companies} fields={fields} />
    </>
  );
}
