import { countSequencesWaiting, getDb, getPeopleSegment, listSequences } from "@app/db";
import Link from "next/link";
import { SequenceBadge } from "@/components/leads/bits";
import { LeadsNav, SequencesNav } from "@/components/leads/LeadsNav";
import { one, type Params } from "@/components/people/filter";
import { plural } from "@/components/people/format";
import { Alert, Badge, Card, EmptyState, Grow, LinkButton, PageHeader, Row, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

/** All sequences. With `?segment=`, choose the one to add those people to. */
export default async function SequencesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const segmentId = one((await searchParams).segment);
  const [all, waiting, segment] = await Promise.all([listSequences(db, account.id), countSequencesWaiting(db, account.id), segmentId ? getPeopleSegment(db, account.id, segmentId) : null]);
  const sequences = segment ? all.filter((entry) => entry.status !== "archived") : all;
  return (
    <>
      <PageHeader title="Sequences" description="Follow-ups you wrote, with waits between them. They stop at the first answer." actions={<LinkButton href="/leads/sequences/new" variant="primary" icon="plus">New sequence</LinkButton>} />
      <LeadsNav />
      <SequencesNav waiting={waiting} />
      <Stack gap={4}>
        {segment && sequences.length > 0 && <Alert tone="info" title={`Which sequence for “${segment.name}”?`}>Choose one, then pick the people. Nobody starts before you say so.</Alert>}
        {sequences.length === 0 ? (
          <EmptyState icon="send" title="No sequences yet" description="Write two or three short follow-ups. Each one becomes a draft for you, or goes out by itself for leads you trust." action={<LinkButton href="/leads/sequences/new">Write the first one</LinkButton>} />
        ) : sequences.map((sequence) => {
          const { counts } = sequence;
          const sends = sequence.autoSend && sequence.steps.some((step) => step.mode === "send");
          return (
            <Card key={sequence.id}>
              <Row gap={3} align="start">
                <Grow style={{ flexBasis: 260 }}>
                  <Row gap={2}><Link href={`/leads/sequences/${sequence.id}`}><strong>{sequence.name}</strong></Link><SequenceBadge status={sequence.status} />{sends && <Badge tone="accent" icon="zap">May send by itself</Badge>}</Row>
                  <div className="ui-muted">{plural(sequence.steps.length, "step")}{sequence.enrollRuleName ? ` · starts for new leads of “${sequence.enrollRuleName}”` : ""}</div>
                </Grow>
                <div>
                  <div>{plural(counts.active + counts.drafted + counts.held, "person", "people")} in it, {counts.replied} of {counts.started} replied</div>
                  {counts.drafted + counts.held > 0 && <Link href={`/leads/sequences/${sequence.id}`}>{plural(counts.drafted + counts.held, "waits", "wait")} for you</Link>}
                </div>
                {segment && <LinkButton size="sm" variant="primary" href={`/leads/sequences/${sequence.id}/add?segment=${segment.id}`}>Choose</LinkButton>}
              </Row>
            </Card>
          );
        })}
      </Stack>
    </>
  );
}
