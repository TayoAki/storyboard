"use client";

import type { ActivityFilters as Filters } from "@app/db";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Field, FilterBar, Grid, Input, Row, SearchInput, Select, Stack } from "@/components/ui";
import { filtersToQuery, hasFilters, SOURCE_OPTIONS, STATUS_OPTIONS } from "./filters";

export type RuleOption = { id: string; name: string };

/** Search and filters for Activity. Every change goes into the URL, so a filtered view can be bookmarked or shared. */
export function ActivityFilters({ filters: applied, rules }: { filters: Filters; rules: RuleOption[] }) {
  const router = useRouter();
  // Controls answer at once; the list follows when the server has the new page.
  const [filters, setFilters] = useState(applied);
  const [text, setText] = useState(applied.q ?? "");
  const latest = useRef(filters);
  latest.current = filters;

  // The URL can also change from elsewhere (the command palette, the back button): follow it.
  // Changes made here are remembered, so a slow answer never overwrites what the user did since.
  const sent = useRef<{ last: string | null; all: Set<string> }>({ last: null, all: new Set() });
  const appliedQuery = filtersToQuery(applied);
  useEffect(() => {
    if (sent.current.all.has(appliedQuery)) {
      if (sent.current.last === appliedQuery) sent.current.all.clear();
      return;
    }
    setFilters(applied);
    setText(applied.q ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedQuery]);

  const go = (next: Filters) => {
    latest.current = next;
    setFilters(next);
    const query = filtersToQuery(next);
    sent.current.last = query;
    sent.current.all.add(query);
    router.replace(query ? `/activity?${query}` : "/activity", { scroll: false });
  };
  const apply = (patch: Partial<Filters>) => {
    const next = { ...latest.current, ...patch };
    if (next.from || next.to) next.tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    go(next);
  };

  // Search as the user types, after a short pause.
  useEffect(() => {
    if (text.trim() === (latest.current.q ?? "")) return;
    const timer = setTimeout(() => apply({ q: text.trim() || undefined }), 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const ruleOptions = [...rules.map((rule) => ({ value: rule.id, label: rule.name })), { value: "none", label: "No rule matched" }];
  // A rule that was deleted can still be in the URL; keep it selectable so the filter stays visible.
  if (filters.rule && !ruleOptions.some((option) => option.value === filters.rule)) ruleOptions.push({ value: filters.rule, label: "A deleted rule" });

  return (
    <FilterBar label="Filter activity">
      <Stack gap={3} style={{ width: "100%" }}>
        <SearchInput aria-label="Search by sender or subject" placeholder="Search by sender or subject" value={text} onChange={setText} onSearch={(value) => apply({ q: value.trim() || undefined })} />
        <Grid min={150} gap={3}>
          <Field label="Status">
            <Select placeholder="Any status" options={STATUS_OPTIONS} value={filters.status ?? ""} onChange={(event) => apply({ status: event.target.value || undefined })} />
          </Field>
          <Field label="Rule">
            <Select placeholder="Any rule" options={ruleOptions} value={filters.rule ?? ""} onChange={(event) => apply({ rule: event.target.value || undefined })} />
          </Field>
          <Field label="Decided by">
            <Select placeholder="Anything" options={SOURCE_OPTIONS} value={filters.source ?? ""} onChange={(event) => apply({ source: event.target.value || undefined })} />
          </Field>
          <Field label="From day">
            <Input type="date" value={filters.from ?? ""} max={filters.to} onChange={(event) => apply({ from: event.target.value || undefined })} />
          </Field>
          <Field label="To day">
            <Input type="date" value={filters.to ?? ""} min={filters.from} onChange={(event) => apply({ to: event.target.value || undefined })} />
          </Field>
        </Grid>
        <Row justify="between">
          <Checkbox label="Only emails with something I can undo" checked={!!filters.undoable} onChange={(event) => apply({ undoable: event.target.checked || undefined })} />
          {hasFilters(filters) && (
            <Button
              size="sm"
              variant="ghost"
              icon="close"
              onClick={() => {
                setText("");
                go({});
              }}
            >
              Clear filters
            </Button>
          )}
        </Row>
      </Stack>
    </FilterBar>
  );
}
