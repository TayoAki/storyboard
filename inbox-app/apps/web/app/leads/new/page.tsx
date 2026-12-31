import { ensureLeadStages, getDb, getPerson } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { leadFormData } from "@/components/leads/form-data";
import { LeadForm } from "@/components/leads/LeadForm";
import { one, type Params } from "@/components/people/filter";
import { personName } from "@/components/people/format";
import { Card, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** A lead added by hand. `?person=` makes it for somebody already known. */
export default async function NewLeadPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureLeadStages(db, account.id);
  const personId = one((await searchParams).person);
  const person = personId ? await getPerson(db, account.id, personId) : null;
  if (personId && !person) notFound();
  return (
    <>
      <PageHeader eyebrow={<Link href="/leads">Leads</Link>} title={person ? `New lead for ${personName(person)}` : "New lead"} description={person ? person.email : undefined} />
      <Card><LeadForm {...await leadFormData(account.id)} person={person ? { id: person.id, name: person.name, email: person.email } : undefined} /></Card>
    </>
  );
}
