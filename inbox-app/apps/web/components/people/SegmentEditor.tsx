"use client";

import { describePeopleFilter, type PeopleFilter } from "@app/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, apiRequest, Button, Card, Field, FormActions, Input, Stack, useConfirm } from "@/components/ui";
import { personName, plural } from "./format";
import { PeopleFilters, type FilterChoices } from "./PeopleFilters";
import { useSave } from "./useSave";

type Found = { total: number; people: { id: string; name: string | null; email: string; companyName: string | null }[] };

/** Write a segment's conditions and see at once who it finds. */
export function SegmentEditor({ segment, start = {}, choices }: { segment?: { id: string; name: string; filter: PeopleFilter }; start?: PeopleFilter; choices: FilterChoices }) {
  const router = useRouter();
  const confirm = useConfirm();
  const { save, busy, problem } = useSave();
  const [name, setName] = useState(segment?.name ?? "");
  const [filter, setFilter] = useState<PeopleFilter>(segment?.filter ?? start);
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(filter);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      const result = await apiRequest<Found>("/api/people/segments/preview", { body: { filter: JSON.parse(key) } });
      if (!live) return;
      setError(result.error);
      if (result.ok) setFound(result.data);
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  const names = (list: { id: string; name: string }[]) => Object.fromEntries(list.map((entry) => [entry.id, entry.name]));

  return (
    <Stack gap={5}>
      <Card title="Conditions" description="All of them must be true.">
        <form onSubmit={(event) => { event.preventDefault(); void save(segment ? `/api/people/segments/${segment.id}` : "/api/people/segments", { method: segment ? "PUT" : "POST", body: { name, filter }, done: "Segment saved", goTo: segment ? undefined : (data) => `/people/segments/${data.id}` }); }}>
          <Stack gap={4}>
            <Field label="Name of the segment" error={problem?.field === "name" ? problem.message : undefined}><Input value={name} maxLength={80} placeholder="Gone quiet" onChange={(event) => setName(event.target.value)} /></Field>
            <PeopleFilters filter={filter} onChange={setFilter} choices={choices} />
            <FormActions error={problem && problem.field !== "name" ? problem.message : null}>
              <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>Save segment</Button>
              {segment ? <Button icon="trash" onClick={async () => { if (await confirm({ title: `Delete “${segment.name}”?`, message: "The people in it stay.", confirmLabel: "Delete", danger: true })) await save(`/api/people/segments/${segment.id}`, { method: "DELETE", done: "Segment deleted", goTo: "/people/segments", toastErrors: true }); }}>Delete</Button> : <Button onClick={() => router.back()}>Cancel</Button>}
            </FormActions>
          </Stack>
        </form>
      </Card>
      {!segment && (
        <Card title={found ? `${plural(found.total, "person", "people")} right now` : "Looking…"} description={describePeopleFilter(filter, { tags: names(choices.tags), companies: names(choices.companies), fields: names(choices.fields) })}>
          {error ? <Alert tone="bad">{error}</Alert> : (
            <Stack gap={2} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {found?.people.map((person) => <li key={person.id} style={{ overflowWrap: "anywhere" }}><Link href={`/people/${person.id}`}>{personName(person)}</Link> <span className="ui-muted">{person.companyName ?? person.email}</span></li>)}
              {found && found.total > found.people.length && <li className="ui-muted">and {(found.total - found.people.length).toLocaleString("en")} more</li>}
            </Stack>
          )}
        </Card>
      )}
    </Stack>
  );
}
