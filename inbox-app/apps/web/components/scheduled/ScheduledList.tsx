"use client";

import type { ScheduledAction } from "@app/db";
import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, EmptyState, FilterBar, SearchInput, Select, Stack } from "@/components/ui";
import { ChangeTimeDialog } from "./ChangeTimeDialog";
import { ScheduledControls } from "./ScheduledControls";
import { ScheduledItem } from "./ScheduledItem";
import { actionName, dayLabel, dayOf, groupByDay } from "./text";
import { useSchedule } from "./useSchedule";
import "./scheduled.css";

/** Everything waiting to run, by day, with one-at-a-time and many-at-once changes. */
export function ScheduledList({ items }: { items: ScheduledAction[] }) {
  const schedule = useSchedule();
  const [query, setQuery] = useState("");
  const [rule, setRule] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [moving, setMoving] = useState(false);
  // The server groups days in UTC; after loading, the reader's own time zone takes over.
  const [local, setLocal] = useState(false);
  useEffect(() => setLocal(true), []);

  const rules = useMemo(() => [...new Set(items.map((item) => item.ruleName).filter((name): name is string => !!name))].sort(), [items]);
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => (!rule || item.ruleName === rule) && (!needle || `${item.subject} ${item.fromEmail} ${actionName(item)}`.toLowerCase().includes(needle)));
  }, [items, query, rule]);
  const zone = local ? undefined : "UTC";
  const groups = groupByDay(shown, (item) => item.runAt, zone);
  const today = local ? dayOf(new Date()) : null;
  // Only what is on screen can be changed: a selection hidden by a filter, or already run, does not count.
  const selection = shown.filter((item) => picked.has(item.id));

  const pick = (ids: string[], on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  /** Keep selected only what could not be changed, so it can be tried again. */
  const settle = (failed: string[] | null) => failed && setPicked(new Set(failed));

  return (
    <Stack gap={5}>
      <FilterBar label="Filter scheduled actions">
        <SearchInput aria-label="Search by email, sender or action" placeholder="Search by email, sender or action" value={query} onChange={setQuery} />
        <Select aria-label="Rule" placeholder="Any rule" value={rule} onChange={(event) => setRule(event.target.value)} options={rules.map((name) => ({ value: name, label: name }))} />
        <Checkbox label={`Select all ${shown.length}`} checked={shown.length > 0 && selection.length === shown.length} onChange={(event) => pick(shown.map((item) => item.id), event.target.checked)} />
      </FilterBar>
      {shown.length === 0 && <EmptyState compact icon="filter" title="Nothing matches" description="Try another search or rule." />}
      {groups.map((group) => (
        <section key={group.day} aria-label={dayLabel(group.day, today)}>
          <h2 className="sch-day">
            {dayLabel(group.day, today)} <span className="ui-muted">{group.items.length}</span>
          </h2>
          <ul className="sch-list">
            {group.items.map((item) => (
              <ScheduledItem
                key={item.id}
                action={item}
                select={<Checkbox label={<span className="ui-sr-only">Select: {actionName(item)} for “{item.subject}”</span>} checked={picked.has(item.id)} onChange={(event) => pick([item.id], event.target.checked)} />}
                controls={<ScheduledControls action={item} />}
              />
            ))}
          </ul>
        </section>
      ))}
      {selection.length > 0 && (
        <div className="sch-bar" role="region" aria-label="Selected actions">
          <strong>{selection.length} selected</strong>
          <Button size="sm" icon="zap" disabled={schedule.busy} onClick={async () => settle(await schedule.runNow(selection))}>Run now</Button>
          <Button size="sm" icon="clock" disabled={schedule.busy} onClick={() => setMoving(true)}>Change time</Button>
          <Button size="sm" variant="danger" disabled={schedule.busy} onClick={async () => settle(await schedule.cancel(selection))}>Cancel {selection.length}</Button>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>Clear</Button>
        </div>
      )}
      {moving && selection.length > 0 && (
        <ChangeTimeDialog
          actions={selection}
          busy={schedule.busy}
          onClose={() => setMoving(false)}
          onMove={async (to) => {
            settle(await schedule.move(selection, to));
            setMoving(false);
          }}
        />
      )}
    </Stack>
  );
}
