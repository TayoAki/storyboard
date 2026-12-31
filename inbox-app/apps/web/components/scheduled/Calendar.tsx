"use client";

import type { ScheduledAction } from "@app/db";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, EmptyState, IconButton, Row, Section, Stack } from "@/components/ui";
import { addMonths, longDay, monthName, monthWeeks, moveDay } from "./month";
import { ScheduledControls } from "./ScheduledControls";
import { ScheduledItem } from "./ScheduledItem";
import { actionName, dayOf, groupByDay } from "./text";
import "./scheduled.css";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const FITS = 3;

/**
 * A month of delayed actions. The grid is one tab stop: arrow keys move by day
 * and week, Home and End within the week, Page Up and Page Down by month. The
 * chosen day's actions are listed below it, which is also how a phone shows them.
 */
export function Calendar({ month, day: initialDay, items }: { month: string; day: string; items: ScheduledAction[] }) {
  const router = useRouter();
  const [day, setDay] = useState(initialDay);
  const [local, setLocal] = useState(false);
  const cell = useRef<HTMLTableCellElement>(null);
  const focusNext = useRef(false);
  useEffect(() => setLocal(true), []);
  useEffect(() => setDay(initialDay), [initialDay]);
  // After a key press the focus follows the day, also into a month that had to be loaded.
  useEffect(() => {
    if (!focusNext.current || !day.startsWith(month)) return;
    focusNext.current = false;
    cell.current?.focus();
  }, [day, month]);

  const byDay = useMemo(() => new Map(groupByDay(items, (item) => item.runAt, local ? undefined : "UTC").map((group) => [group.day, group.items])), [items, local]);
  const today = local ? dayOf(new Date()) : null;
  const chosen = byDay.get(day) ?? [];
  const time = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: local ? undefined : "UTC" });

  const go = (next: string) => {
    setDay(next);
    if (!next.startsWith(month)) router.push(`/scheduled/calendar?month=${next.slice(0, 7)}&day=${next}`, { scroll: false });
  };
  const summary = (list: ScheduledAction[]) => {
    const waiting = list.filter((item) => item.status === "scheduled").length;
    return [waiting && `${waiting} waiting`, list.length - waiting && `${list.length - waiting} finished`].filter(Boolean).join(", ") || "nothing scheduled";
  };

  return (
    <Stack gap={5}>
      <Row justify="between">
        <h2 aria-live="polite" style={{ margin: 0 }}>{monthName(month)}</h2>
        <Row gap={1}>
          <IconButton icon="chevron-left" label="Previous month" onClick={() => go(`${addMonths(month, -1)}-01`)} />
          <Button size="sm" onClick={() => go(dayOf(new Date()))}>Today</Button>
          <IconButton icon="chevron-right" label="Next month" onClick={() => go(`${addMonths(month, 1)}-01`)} />
        </Row>
      </Row>
      <table
        className="sch-cal"
        role="grid"
        aria-label={`Scheduled actions in ${monthName(month)}`}
        onKeyDown={(event) => {
          const next = moveDay(day, event.key);
          if (!next || event.ctrlKey || event.metaKey || event.altKey) return;
          event.preventDefault();
          focusNext.current = true;
          go(next);
        }}
      >
        <thead>
          <tr>
            {WEEKDAYS.map((name) => (
              <th key={name} scope="col" abbr={name}>{name.slice(0, 3)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(month).map((week) => (
            <tr key={week[0]}>
              {week.map((date) => {
                const list = byDay.get(date) ?? [];
                const selected = date === day;
                return (
                  <td
                    key={date}
                    ref={selected ? cell : undefined}
                    role="gridcell"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    aria-current={date === today ? "date" : undefined}
                    aria-label={`${longDay(date)}, ${summary(list)}`}
                    data-outside={!date.startsWith(month)}
                    data-day={date}
                    onClick={() => go(date)}
                  >
                    <span className="sch-date">{Number(date.slice(8))}</span>
                    {list.slice(0, list.length > FITS ? FITS - 1 : FITS).map((item) => (
                      <span key={item.id} className="sch-event" data-over={item.status !== "scheduled"}>
                        {time.format(new Date(item.runAt))} {actionName(item)}
                      </span>
                    ))}
                    {list.length > FITS && <span className="sch-event">and {list.length - FITS + 1} more</span>}
                    {list.length > 0 && <span className="sch-count" data-waiting={list.some((item) => item.status === "scheduled")}>{list.length}</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <Section title={longDay(day)} description={chosen.length ? `${summary(chosen)}.` : undefined}>
        {chosen.length === 0 ? (
          <EmptyState compact icon="calendar" title="Nothing on this day" description="Choose another day in the calendar." />
        ) : (
          <ul className="sch-list">
            {chosen.map((item) => (
              <ScheduledItem key={item.id} action={item} controls={item.status === "scheduled" ? <ScheduledControls action={item} /> : undefined} />
            ))}
          </ul>
        )}
      </Section>
    </Stack>
  );
}
