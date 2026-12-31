"use client";

import { useState } from "react";
import { Button, Card, EmptyState, FilterBar, LinkButton, SearchInput, Select, Tabs, useApi, useToast } from "@/components/ui";
import { ReplyRow } from "./ReplyRow";
import { due, overdue, snoozed, tabOf, visibleItems, type ReplyFilter, type ReplyItem, type ReplySort, type ReplyTab } from "./types";

const SAMPLE_QUESTION = {
  from: "dana@acme.test",
  fromName: "Dana Reyes",
  subject: "Quote for 40 seats",
  body: "Hi,\n\nWe are looking at moving our team of 40 over next month. Could you send me a quote by Thursday?\n\nThanks,\nDana",
  authPass: true,
};

type Props = { items: ReplyItem[]; now: string; overdueDays: number; sandbox: boolean };

export function ReplyBoard({ items, now: nowIso, overdueDays, sandbox }: Props) {
  const now = Date.parse(nowIso);
  const [tab, setTab] = useState<ReplyTab>("mine");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ReplySort>("oldest");
  const [filter, setFilter] = useState<ReplyFilter>("all");

  const awake = items.filter((item) => !snoozed(item, now));
  const count = (which: ReplyTab) => awake.filter((item) => tabOf(item) === which).length;

  const panel = (which: ReplyTab) => {
    const mine = items.filter((item) => tabOf(item) === which);
    const rows = visibleItems(items, { tab: which, query, filter, sort, now, overdueDays });
    const number = (test: (item: ReplyItem) => boolean) => mine.filter(test).length;
    const filters: { value: ReplyFilter; label: string }[] = [
      { value: "all", label: "All" },
      { value: "overdue", label: `Overdue (${number((item) => !snoozed(item, now) && overdue(item, now, overdueDays))})` },
      ...(which === "mine"
        ? [
            { value: "urgent" as const, label: `Urgent (${number((item) => !snoozed(item, now) && item.urgency === "high")})` },
            { value: "unchecked" as const, label: `Not checked (${number((item) => !snoozed(item, now) && item.state === "unclassified")})` },
          ]
        : [{ value: "drafted" as const, label: `With a follow-up draft (${number((item) => !snoozed(item, now) && item.followUp?.status === "drafted")})` }]),
      { value: "snoozed", label: `Snoozed (${number((item) => snoozed(item, now))})` },
    ];
    const dueRows = rows.filter((item) => due(item, now));
    const rest = rows.filter((item) => !due(item, now));
    const list = (part: ReplyItem[], label: string) => (
      <ul aria-label={label} style={{ margin: 0, padding: 0 }}>
        {part.map((item) => <ReplyRow key={item.id} item={item} now={now} overdueDays={overdueDays} sandbox={sandbox} />)}
      </ul>
    );
    const heading = (text: string) => <h3 style={{ margin: 0, padding: "var(--s-3) var(--s-4)", borderTop: "1px solid var(--line)", fontSize: "var(--text-sm)" }}>{text}</h3>;
    const filtering = query.trim() !== "" || filter !== "all";

    return (
      <Card flush>
        <div style={{ padding: "var(--s-3) var(--s-4)" }}>
          <FilterBar label={which === "mine" ? "Filter emails that need my reply" : "Filter emails waiting on them"}>
            <SearchInput aria-label="Search by person, subject or reason" placeholder="Search person or subject" value={query} onChange={setQuery} />
            <Select
              aria-label="Show"
              value={filters.some((option) => option.value === filter) ? filter : "all"}
              onChange={(event) => setFilter(event.target.value as ReplyFilter)}
              options={filters}
            />
            <Select
              aria-label="Sort by"
              value={which === "theirs" && sort === "urgency" ? "oldest" : sort}
              onChange={(event) => setSort(event.target.value as ReplySort)}
              options={[
                { value: "oldest", label: "Oldest first" },
                { value: "newest", label: "Newest first" },
                ...(which === "mine" ? [{ value: "urgency", label: "Urgent first" }] : []),
              ]}
            />
          </FilterBar>
        </div>
        {rows.length === 0 ? (
          <div style={{ borderTop: "1px solid var(--line)" }}>
            {filtering ? (
              <EmptyState compact icon="search" title="Nothing matches" description="Try a different search or filter." action={<Button size="sm" onClick={() => { setQuery(""); setFilter("all"); }}>Clear filters</Button>} />
            ) : which === "mine" ? (
              <EmptyState
                compact icon="check-circle" title="Nobody is waiting on you"
                description="When someone asks you something by email, it shows up here until you answer."
                action={sandbox ? <SampleButton /> : undefined}
              />
            ) : (
              <EmptyState compact icon="clock" title="You are not waiting on anyone" description="After you reply to someone, the conversation moves here until they answer." />
            )}
          </div>
        ) : (
          <>
            {dueRows.length > 0 && <>{heading(`Due (${dueRows.length})`)}{list(dueRows, "Due")}</>}
            {dueRows.length > 0 && rest.length > 0 && heading(`Not due yet (${rest.length})`)}
            {rest.length > 0 && list(rest, which === "mine" ? "Emails that need my reply" : "Emails waiting on them")}
          </>
        )}
      </Card>
    );
  };

  return (
    <Tabs
      label="Reply tracking"
      value={tab}
      onChange={(id) => { setTab(id as ReplyTab); setFilter("all"); }}
      items={[
        { id: "mine", label: `Needs my reply (${count("mine")})`, content: panel("mine") },
        { id: "theirs", label: `Waiting on them (${count("theirs")})`, content: panel("theirs") },
      ]}
    />
  );
}

/** Sandbox only: deliver an example email that asks a question, through the normal sandbox delivery route. */
function SampleButton() {
  const api = useApi();
  const toast = useToast();
  return (
    <>
      <Button
        size="sm" icon="mail" loading={api.busy}
        onClick={async () => {
          const result = await api.run("/api/ingest/sandbox", { body: SAMPLE_QUESTION });
          if (result.ok) toast.success("Sample email delivered", "It appears here once the worker has read it.");
          else toast.error("Could not deliver the sample email", result.error);
        }}
      >
        Deliver a sample question
      </Button>{" "}
      <LinkButton size="sm" variant="ghost" href="/sandbox">Write your own</LinkButton>
    </>
  );
}
