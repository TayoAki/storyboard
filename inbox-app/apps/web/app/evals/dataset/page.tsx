import { loadDataset } from "@app/evals/dataset";
import { notFound } from "next/navigation";
import { DatasetEntry, entryTitle } from "@/components/evals/DatasetView";
import { language, words } from "@/components/evals/format";
import { Alert, Button, Card, EmptyState, Field, Grid, Input, LinkButton, PageHeader, Pagination, Row, Select, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import { devPagesEnabled } from "@/lib/nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Evaluation dataset · Inbox app" };

const PARTS = [
  { value: "cases", label: "Emails for the starter rules" }, { value: "engine", label: "Emails for several rules" }, { value: "authoring", label: "Rule requests" },
  { value: "drafts", label: "Emails for reply drafts" }, { value: "judge", label: "Drafts for the judge check" }, { value: "tasks", label: "Emails for task suggestions" },
] as const;
const PER_PAGE = 30;
type Query = { part?: string; group?: string; language?: string; q?: string; page?: string };

export default async function DatasetPage({ searchParams }: { searchParams: Promise<Query> }) {
  if (!devPagesEnabled()) notFound();
  if (!(await currentAccount())) return null;
  const query = await searchParams;
  const dataset = loadDataset();
  const part = PARTS.find((item) => item.value === query.part)?.value ?? "cases";
  const all = dataset[part];
  const groups = [...new Set(all.map((item) => entryTitle(item).group))].sort();
  const languages = [...new Set(all.map((item) => item.language))].sort();
  const group = groups.includes(query.group ?? "") ? query.group! : "";
  const chosen = languages.find((code) => code === query.language) ?? "";
  const search = (query.q ?? "").trim().toLowerCase();
  const found = all.filter((item) => (!group || entryTitle(item).group === group) && (!chosen || item.language === chosen) && (!search || JSON.stringify(item).toLowerCase().includes(search)));
  const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1));
  const href = (at: number) => `/evals/dataset?${new URLSearchParams({ part, group, language: chosen, q: query.q ?? "", page: String(at) })}`;

  return (
    <>
      <PageHeader title="Evaluation dataset" description={`${dataset.cases.length + dataset.engine.length} invented emails with the right answer for each, plus ${dataset.authoring.length} rule requests, ${dataset.drafts.length} emails to answer, ${dataset.judge.length} drafts to judge and ${dataset.tasks.length} emails for task suggestions. Version ${dataset.version}.`} actions={<LinkButton href="/evals" icon="arrow-left">Evaluations</LinkButton>} />
      <Stack gap={5}>
        <Alert tone="info" title="What this set can and cannot tell you">
          The people who built the app wrote both the emails and the right answers. It shows clear mistakes and changes between versions. It does not show how often the app is right on your mail.
        </Alert>
        <Card>
          <Row>{PARTS.map((item) => <LinkButton key={item.value} size="sm" href={`/evals/dataset?part=${item.value}`} variant={item.value === part ? "primary" : "secondary"} aria-current={item.value === part ? "true" : undefined}>{item.label} ({dataset[item.value].length})</LinkButton>)}</Row>
          <form key={`${part}:${group}:${chosen}:${search}`} action="/evals/dataset" style={{ marginTop: "var(--s-4)" }}>
            <input type="hidden" name="part" value={part} />
            <Grid min={180}>
              <Field label="Kind"><Select name="group" defaultValue={group} options={[{ value: "", label: "All" }, ...groups.map((value) => ({ value, label: words(value) }))]} /></Field>
              <Field label="Language"><Select name="language" defaultValue={chosen} options={[{ value: "", label: "All" }, ...languages.map((value) => ({ value, label: language(value) }))]} /></Field>
              <Field label="Contains"><Input name="q" defaultValue={query.q ?? ""} maxLength={100} /></Field>
            </Grid>
            <Row style={{ marginTop: "var(--s-3)" }}><Button type="submit" variant="primary">Show</Button><LinkButton href={`/evals/dataset?part=${part}`}>Clear</LinkButton></Row>
          </form>
        </Card>
        {found.length === 0 ? <Card><EmptyState compact title="Nothing matches" description="Try another kind, language or word." /></Card> : <Stack gap={2}>{found.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((item) => <DatasetEntry key={item.id} item={item} />)}</Stack>}
        <Pagination page={page} pageCount={pages} hrefFor={href} summary={`${found.length} ${found.length === 1 ? "entry" : "entries"}`} />
      </Stack>
    </>
  );
}
