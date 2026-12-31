"use client";

import type { Person } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Combobox, Field, FormActions, RadioGroup, Stack, apiRequest, type ComboOption } from "@/components/ui";
import { personName, plural } from "./format";
import { useSave } from "./useSave";

type Side = "keep" | "gone";
const PARTS: ["name" | "company" | "jobTitle" | "phone", string, (person: Person) => string | null][] = [["name", "Name", (p) => p.name], ["company", "Company", (p) => p.companyName], ["jobTitle", "Job title", (p) => p.jobTitle], ["phone", "Phone", (p) => p.phone]];

/** Two entries side by side: which one stays, and whose details are right. */
export function MergeForm({ a, b }: { a: Person; b: Person }) {
  const router = useRouter();
  const { save, busy, problem } = useSave();
  const [stay, setStay] = useState(a.emailsIn + a.emailsOut >= b.emailsIn + b.emailsOut ? a.id : b.id);
  const [choice, setChoice] = useState<Partial<Record<(typeof PARTS)[number][0], string>>>({});
  const [keep, gone] = stay === a.id ? [a, b] : [b, a];
  const different = PARTS.filter(([, , read]) => read(a) && read(b) && read(a) !== read(b));
  const sideOf = (id: string | undefined): Side | undefined => (id === undefined ? undefined : id === keep.id ? "keep" : "gone");
  return (
    <Card>
      <form onSubmit={(event) => {
        event.preventDefault();
        void save("/api/people/merge", { body: { keepId: keep.id, goneId: gone.id, choice: Object.fromEntries(different.map(([part]) => [part, sideOf(choice[part])]).filter(([, side]) => side)) }, done: "Merged. You can undo it under Duplicates.", goTo: `/people/${keep.id}` });
      }}>
        <Stack gap={5}>
          <RadioGroup label="Which entry stays?" name="stay" value={stay} onChange={setStay} hint="Its address stays the main one. Everything of the other moves over to it."
            options={[a, b].map((person) => ({ value: person.id, label: `${personName(person)} (${person.email})`, hint: `${plural(person.emailsIn + person.emailsOut, "email")}${person.openLeads ? `, ${plural(person.openLeads, "open lead")}` : ""}` }))} />
          {different.map(([part, label, read]) => (
            <RadioGroup key={part} label={label} name={part} inline value={choice[part] ?? keep.id} onChange={(id) => setChoice({ ...choice, [part]: id })} options={[a, b].map((person) => ({ value: person.id, label: read(person)! }))} />
          ))}
          <Alert tone="info" title="What happens">
            Addresses, history, notes, tags and leads end up together. If both are in the same sequence, only the one further along goes on. An email that is waiting to go out keeps its address. You can undo the merge later.
          </Alert>
          {(a.blocked || b.blocked) && <Alert tone="warn" title="One of them is on the do-not-contact list">After the merge, no sequence writes to either address.</Alert>}
          <FormActions error={problem?.message}><Button type="submit" variant="primary" loading={busy}>Merge</Button><Button onClick={() => router.back()}>Cancel</Button></FormActions>
        </Stack>
      </form>
    </Card>
  );
}

/** Find the other person to merge with. */
export function PickPerson({ first }: { first: { id: string; name: string | null; email: string } }) {
  const router = useRouter();
  const [options, setOptions] = useState<ComboOption[]>([]);
  const [loading, setLoading] = useState(false);
  const search = async (q: string) => {
    setLoading(true);
    const found = await apiRequest<{ people: { id: string; name: string | null; email: string }[] }>(`/api/people?q=${encodeURIComponent(q)}`, { method: "GET" });
    setLoading(false);
    if (found.ok) setOptions(found.data.people.filter((person) => person.id !== first.id).map((person) => ({ value: person.id, label: personName(person), hint: person.name ? person.email : undefined })));
  };
  return (
    <Card title={`Who is the same person as ${personName(first)}?`}>
      <Field label="Find them by name or address"><Combobox options={options} loading={loading} onSearch={(text) => void search(text)} onChange={(id) => { if (id) router.push(`/people/merge?a=${first.id}&b=${id}`); }} placeholder="Start typing" /></Field>
    </Card>
  );
}
