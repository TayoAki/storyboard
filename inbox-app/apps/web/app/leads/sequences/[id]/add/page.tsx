import { getDb, getPeopleSegment, getSequence, listLeads, listPeople, type Lead360 } from "@app/db";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EnrollForm, type Candidate } from "@/components/leads/EnrollForm";
import { one, type Params } from "@/components/people/filter";
import { personName } from "@/components/people/format";
import { RightsNotice } from "@/components/people/RightsNotice";
import { Alert, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const LISTED = 500;

/** Choose who starts in a sequence: open leads first, or everybody in a segment (`?segment=`). */
export default async function AddToSequencePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const sequence = await getSequence(db, account.id, (await params).id);
  if (!sequence || sequence.status === "archived") notFound();
  const query = await searchParams;
  const segmentId = one(query.segment);
  const everybody = one(query.who) === "all";
  const segment = segmentId ? await getPeopleSegment(db, account.id, segmentId) : null;
  if (segmentId && !segment) notFound();

  const [{ leads }, { people, total }, busy] = await Promise.all([
    listLeads(db, account.id, { state: "open" }, { pageSize: 2000 }), listPeople(db, account.id, segment?.filter ?? (everybody ? {} : { lead: "open" }), { sort: "last", pageSize: LISTED }),
    db.query<{ contact_id: string }>("select contact_id from sequence_enrollments where mail_account_id = $1 and status in ('active', 'drafted', 'held')", [account.id]),
  ]);
  const leadOf = new Map<string, Lead360>();
  // The lead a trusted form tool reported goes first: it is the one a sequence would choose.
  for (const lead of [...leads].sort((a, b) => Number(a.trusted) - Number(b.trusted))) leadOf.set(lead.contactId, lead);
  const inOne = new Set(busy.map((row) => row.contact_id));
  const candidates: Candidate[] = people.filter((person) => !inOne.has(person.id)).map((person) => {
    const lead = leadOf.get(person.id);
    return { contactId: person.id, leadId: lead?.id ?? null, name: personName(person), email: person.email, about: lead ? `${lead.title}, ${lead.stageName}` : (person.companyName ?? ""), blocked: person.blocked, sends: Boolean(sequence.autoSend && sequence.steps.some((step) => step.mode === "send") && lead?.trusted) };
  });
  const base = `/leads/sequences/${sequence.id}/add`;
  return (
    <>
      <PageHeader eyebrow={<Link href={`/leads/sequences/${sequence.id}`}>{sequence.name}</Link>} title="Add people" description={segment ? `From the segment “${segment.name}”.` : everybody ? "Everybody in your people." : "People with an open lead."} />
      <Stack gap={4}>
        <RightsNotice need="send">Adding somebody to a sequence lets it write to them.</RightsNotice>
        <Row gap={2}><LinkButton size="sm" href={base} variant={!segment && !everybody ? "primary" : "secondary"}>Open leads</LinkButton><LinkButton size="sm" href={`${base}?who=all`} variant={everybody ? "primary" : "secondary"}>Everybody</LinkButton><LinkButton size="sm" href="/people/segments" variant={segment ? "primary" : "secondary"}>{segment ? segment.name : "A segment…"}</LinkButton></Row>
        {sequence.status === "paused" && <Alert tone="info">This sequence is paused. People you add wait until you switch it on.</Alert>}
        <EnrollForm key={`${segmentId ?? ""}${everybody}`} sequenceId={sequence.id} candidates={candidates} more={Math.max(0, total - people.length)} on={sequence.status === "active"} />
      </Stack>
    </>
  );
}
