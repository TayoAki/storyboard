"use client";

import type { DuplicateSuggestion, MergeRecord, Person } from "@app/db";
import Link from "next/link";
import { Badge, Button, Card, EmptyState, Grid, Grow, LinkButton, Row, Stack, useConfirm } from "@/components/ui";
import { day, dayTime, personName, plural } from "./format";
import { useSave } from "./useSave";

const Side = ({ person, tz }: { person: Person; tz: string }) => (
  <div style={{ overflowWrap: "anywhere" }}>
    <Link href={`/people/${person.id}`}><strong>{personName(person)}</strong></Link>
    <div>{person.emails.join(", ")}</div>
    <div className="ui-muted">{[person.companyName, plural(person.emailsIn + person.emailsOut, "email"), person.lastAt ? `last on ${day(person.lastAt, tz)}` : "never in touch"].filter(Boolean).join(" · ")}</div>
  </div>
);

export function DuplicateList({ pairs, more, tz }: { pairs: DuplicateSuggestion[]; more: number; tz: string }) {
  const { save, busy } = useSave();
  if (pairs.length === 0) return <EmptyState icon="users" title="No duplicates found" description="People with the same name, or the same words in front of the @, are listed here for you to decide." />;
  return (
    <Stack gap={4}>
      {pairs.map(({ a, b, reason, sure }) => (
        <Card key={`${a.id}${b.id}`}>
          <Stack gap={3}>
            <Row gap={2}>{sure && <Badge tone="warn">Very likely</Badge>}<span className="ui-muted">{reason}{sure ? ", at the same company" : ""}</span></Row>
            <Grid min={240}><Side person={a} tz={tz} /><Side person={b} tz={tz} /></Grid>
            <Row gap={2}>
              <LinkButton size="sm" variant="primary" href={`/people/merge?a=${a.id}&b=${b.id}`}>Compare and merge</LinkButton>
              <Button size="sm" loading={busy} onClick={() => save("/api/people/duplicates", { body: { a: a.id, b: b.id }, done: "Noted: two different people", toastErrors: true })}>Two different people</Button>
            </Row>
          </Stack>
        </Card>
      ))}
      {more > 0 && <p className="ui-muted">{plural(more, "more pair")} will show up as you go through these.</p>}
    </Stack>
  );
}

export function MergeHistory({ merges, tz }: { merges: MergeRecord[]; tz: string }) {
  const confirm = useConfirm();
  const { save, busy } = useSave();
  return (
    <Card title="Merged earlier">
      <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {merges.map((merge) => (
          <li key={merge.id}>
            <Row gap={3}>
              <Grow style={{ flexBasis: 240 }}><span>{merge.goneName} into <Link href={`/people/${merge.keptId}`}>{merge.keptName}</Link></span><div className="ui-muted">{dayTime(merge.at, tz)}</div></Grow>
              {merge.undoneAt ? <Badge>Undone</Badge> : <Button size="sm" icon="undo" loading={busy} onClick={async () => { if (await confirm({ title: "Take them apart again?", message: `${merge.goneName} comes back with their addresses, notes, tags and leads. What you changed since stays. A sequence that stopped because of the merge does not start again.`, confirmLabel: "Undo the merge" })) await save(`/api/people/merge/${merge.id}/undo`, { done: "Two people again", toastErrors: true }); }}>Undo</Button>}
            </Row>
          </li>
        ))}
      </Stack>
    </Card>
  );
}
