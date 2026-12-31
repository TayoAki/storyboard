"use client";

import { describeSearch, isBlankSearch, searchParams, type SearchFields } from "@app/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, Button, Card, Collapsible, Dialog, EmptyState, ErrorState, Field, FormActions, Grid, Input, Row, SearchInput, Stack } from "@/components/ui";
import { ResultsList } from "./ResultsList";
import { IfMay } from "./Rights";
import { draftOf, readDraft, type FieldErrors } from "./search-draft";
import { SearchFieldsEditor } from "./SearchFieldsEditor";
import type { ThreadPage } from "./types";
import { useSave } from "./useSave";
import "./mail.css";

type Props = { fields: SearchFields; errors: FieldErrors | null; page: ThreadPage | null; failed: boolean; labels: string[]; saved: { id: string; name: string; href: string; what: string }[] };

/** The whole search lives in the address, so it can be bookmarked and Back returns to it. */
export function SearchScreen({ fields, errors: given, page, failed, labels, saved }: Props) {
  const router = useRouter();
  const [draft, setDraft] = useState(() => draftOf(fields));
  const [errors, setErrors] = useState(given);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const { save, busy, problem } = useSave();
  const query = searchParams(fields).toString();
  const blank = isBlankSearch(fields);
  const detailed = Object.keys(fields).some((field) => field !== "q");
  const search = (from = draft) => {
    const read = readDraft(from);
    setErrors(read.errors);
    if (!read.errors) router.push(`/mail/search?${searchParams(read.fields)}`);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    search();
  };
  const keep = async (event: FormEvent) => {
    event.preventDefault();
    if (await save("/api/mail/searches", { body: { name, search: fields } }, { done: "Search saved", note: "Find it under Saved searches." })) setNaming(false);
  };
  return (
    <Stack gap={5}>
      <Card>
        <form onSubmit={submit}>
          <Stack gap={4}>
            <SearchInput aria-label="Search your mail" value={draft.q} onChange={(q) => setDraft({ ...draft, q })} onSearch={(q) => search({ ...draft, q })} placeholder="Words anywhere in the email" />
            <Collapsible title="More conditions" defaultOpen={detailed || !!errors}>
              <SearchFieldsEditor draft={draft} onChange={(next) => { setDraft(next); setErrors(null); }} errors={errors} labels={labels} />
            </Collapsible>
            <FormActions error={errors ? "Check the fields marked above." : undefined}>
              <Button type="submit" variant="primary" icon="search">Search</Button>
              {!blank && <Button onClick={() => router.push("/mail/search")}>Start over</Button>}
              {!blank && !given && <IfMay need="act"><Button icon="star" onClick={() => setNaming(true)}>Save this search</Button></IfMay>}
            </FormActions>
          </Stack>
        </form>
      </Card>
      {failed ? (
        <ErrorState title="The search could not be done" message="The mailbox could not be read just now. Check that it is connected, then try again." action={<Button onClick={() => router.refresh()}>Try again</Button>} />
      ) : blank || !page ? (
        saved.length > 0 ? (
          <Card title="Your saved searches" actions={<Link href="/mail/searches">Manage</Link>}>
            <Grid min={240} gap={3}>{saved.map((entry) => <div key={entry.id}><Link href={entry.href}>{entry.name}</Link><div className="ui-muted">{entry.what}</div></div>)}</Grid>
          </Card>
        ) : <EmptyState icon="search" title="What are you looking for?" description="Type a word, or open “More conditions” to search by sender, day, label, size or files. A search you use often can be saved." />
      ) : (
        <>
          <p className="ui-muted" style={{ margin: 0 }}>{describeSearch(fields)}</p>
          <ResultsList key={query} initial={page} query={query} view={fields.view ?? "all"} empty={<EmptyState icon="search" title="Nothing matches" description="Try fewer conditions, or look in All mail." action={fields.view && fields.view !== "all" ? <Button onClick={() => { const next = { ...draft, view: "all" as const }; setDraft(next); search(next); }}>Look in all mail</Button> : undefined} />} />
        </>
      )}
      <Dialog open={naming} onClose={() => setNaming(false)} title="Save this search" size="sm" description={describeSearch(fields)}>
        <form onSubmit={(event) => void keep(event)}>
          <Stack gap={4}>
            <Field label="Name" required error={problem ?? undefined}><Input value={name} maxLength={60} data-autofocus onChange={(event) => setName(event.target.value)} /></Field>
            <Row><Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>Save</Button></Row>
          </Stack>
        </form>
      </Dialog>
      {problem && !naming && <Alert tone="bad">{problem}</Alert>}
    </Stack>
  );
}
