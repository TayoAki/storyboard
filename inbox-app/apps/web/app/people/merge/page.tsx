import { getDb, getPerson } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { one, type Params } from "@/components/people/filter";
import { MergeForm, PickPerson } from "@/components/people/MergeForm";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** Two entries side by side, `?a=` and `?b=`. With only one, find the other first. */
export default async function MergePage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const params = await searchParams;
  const db = getDb();
  const [a, b] = await Promise.all([params.a, params.b].map((value) => (one(value) ? getPerson(db, account.id, one(value)!) : null)));
  if (!a || (params.b && !b) || a.id === b?.id) notFound();
  return (
    <>
      <PageHeader eyebrow={<Link href="/people/duplicates">Duplicates</Link>} title="Merge two entries" />
      {b ? <MergeForm a={a} b={b} /> : <PickPerson first={{ id: a.id, name: a.name, email: a.email }} />}
    </>
  );
}
