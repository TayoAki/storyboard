import { getDb, getSequence, listEnrollments } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sequenceFormData } from "@/components/leads/sequence-data";
import { SequenceForm } from "@/components/leads/SequenceForm";
import { PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function EditSequencePage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const sequence = await getSequence(db, account.id, (await params).id);
  if (!sequence) notFound();
  const counts = await Promise.all((["active", "drafted", "held"] as const).map((status) => listEnrollments(db, account.id, { sequenceId: sequence.id, status }, { pageSize: 1 })));
  return (
    <>
      <PageHeader eyebrow={<Link href={`/leads/sequences/${sequence.id}`}>{sequence.name}</Link>} title="Edit sequence" />
      <SequenceForm sequence={sequence} people={counts.reduce((sum, entry) => sum + entry.total, 0)} {...await sequenceFormData(account.id)} />
    </>
  );
}
