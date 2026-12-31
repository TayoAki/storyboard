"use client";

import { addMonths, dayLabel, monthGrid, monthLabel, offsetLabel, rangeLabel, wallParts, zoneName } from "@app/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Field, IconButton, Row, Select, Spinner, Stack } from "@/components/ui";
import styles from "./booking.module.css";

export type LoadSlots = (from: string, days: number) => Promise<{ slots: string[] } | { error: string }>;

/**
 * A month of days with free times, then the times of one day, shown in the
 * reader's own time zone (which they can change). It knows nothing but the
 * free starts it was given.
 */
export function SlotPicker({ load, minutes, value, onChange, zone, onZone, zones, reload = 0 }: { load: LoadSlots; minutes: number; value: string | null; onChange: (slot: string | null) => void; zone: string; onZone: (zone: string) => void; zones: string[]; /** Change it to read the times again. */ reload?: number }) {
  const today = wallParts(new Date(), zone).day;
  const [month, setMonth] = useState(() => `${today.slice(0, 7)}-01`);
  const [day, setDay] = useState<string | null>(null);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const shownZone = useRef(zone);
  shownZone.current = zone;
  const loader = useRef(load);
  loader.current = load;
  // Without a time anywhere in this month, look at the next one by itself, once.
  const untouched = useRef(true);

  useEffect(() => {
    let current = true;
    setSlots(null);
    setError(null);
    loader.current(month, 31).then((result) => {
      if (!current) return;
      if ("error" in result) return setError(result.error);
      // The answer reaches a day past the month on both sides, for time zones: only this month's days count here.
      const here = result.slots.some((slot) => wallParts(new Date(slot), shownZone.current).day.slice(0, 7) === month.slice(0, 7));
      if (!here && untouched.current) { untouched.current = false; return setMonth(addMonths(month, 1)); }
      setSlots(result.slots);
    });
    return () => { current = false; };
  }, [month, reload, again]);

  const byDay = useMemo(() => {
    const days = new Map<string, string[]>();
    for (const slot of slots ?? []) { const wall = wallParts(new Date(slot), zone); days.set(wall.day, [...(days.get(wall.day) ?? []), slot]); }
    return days;
  }, [slots, zone]);
  const firstFree = [...byDay.keys()].find((one) => one.slice(0, 7) === month.slice(0, 7));
  const open = day && byDay.has(day) ? day : (firstFree ?? null);
  const move = (count: number) => { untouched.current = false; setMonth(addMonths(month, count)); setDay(null); onChange(null); };

  return (
    <Stack gap={4}>
      <Field label="Times are shown in"><Select value={zone} onChange={(event) => onZone(event.target.value)} options={zones.map((one) => ({ value: one, label: `${zoneName(one)} (${offsetLabel(new Date(), one)})` }))} /></Field>
      <div className={styles.pick}>
        <div>
          <Row justify="between">
            <IconButton icon="chevron-left" label="Earlier month" disabled={month.slice(0, 7) <= today.slice(0, 7)} onClick={() => move(-1)} />
            <strong aria-live="polite">{monthLabel(month)}</strong>
            <IconButton icon="chevron-right" label="Later month" onClick={() => move(1)} />
          </Row>
          <div className={styles.week} aria-hidden="true">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => <span key={name}>{name}</span>)}</div>
          <div className={styles.days} role="group" aria-label="Days">
            {monthGrid(month, 1).map((one) => {
              const free = byDay.get(one)?.length ?? 0;
              if (one.slice(0, 7) !== month.slice(0, 7)) return <span key={one} />;
              return <button key={one} type="button" className={`${styles.day} ${free ? styles.free : ""}`} disabled={!free} aria-pressed={one === open} aria-label={`${dayLabel(one)}, ${free ? `${free} free` : "nothing free"}`} onClick={() => { setDay(one); onChange(null); }}>{Number(one.slice(8))}</button>;
            })}
          </div>
        </div>
        <div>
          {error ? <Alert tone="bad" actions={<Button size="sm" onClick={() => setAgain(again + 1)}>Try again</Button>}>{error}</Alert> : slots === null ? <Spinner label="Loading free times" /> : !open ? <p className="ui-muted">Nothing is free this month. Try the next one.</p> : (
            <Stack gap={2}>
              <strong>{dayLabel(open)}</strong>
              <div className={styles.times}>
                {byDay.get(open)!.map((slot) => <Button key={slot} variant={slot === value ? "primary" : "secondary"} aria-pressed={slot === value} aria-label={rangeLabel(new Date(slot), new Date(Date.parse(slot) + minutes * 60_000), zone)} onClick={() => onChange(slot)}>{wallParts(new Date(slot), zone).time}</Button>)}
              </div>
            </Stack>
          )}
        </div>
      </div>
    </Stack>
  );
}

/** The reader's own zone, once the browser is running; `fallback` until then, so the server and the first paint agree. */
export function useOwnZone(fallback: string): [string, (zone: string) => void, boolean] {
  const [zone, setZone] = useState(fallback);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try { setZone(Intl.DateTimeFormat().resolvedOptions().timeZone || fallback); } catch { /* keep the fallback */ }
    setReady(true);
  }, [fallback]);
  return [zone, setZone, ready];
}
