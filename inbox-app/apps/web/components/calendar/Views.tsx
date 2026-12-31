import { dayLabel, minutesToClock, MONTH_LONG, offsetLabel, zoneName } from "@app/core";
import type { CalendarRow, EventOccurrence } from "@app/db";
import Link from "next/link";
import type { CSSProperties } from "react";
import { ButtonGroup, cx, EmptyState, LinkButton, Row, Toolbar } from "@/components/ui";
import { SampleButton } from "./controls";
import { VIEWS } from "./links";
import styles from "./calendar.module.css";
import { bars, blocks, dayNumber, hourRange, toItem, weekdayName, type ViewItem } from "./view";

/** The four ways to look at a calendar. Server components: every event is a link, so they work before any script has loaded. */

const color = (number: number) => styles[`c${number}`];
const label = (item: ViewItem) => `${item.title}, ${item.when}, ${item.calendar}${item.tentative ? ", not confirmed" : ""}`;
export const ColorDot = ({ color: number }: { color: number }) => <span className={cx(styles.dot, color(number))} aria-hidden="true" />;

/** Which view, back, today, forward, and the date in words. The other views open on the same date. */
export function ViewBar({ path, day, previous, next, title, zone }: { path: string; day: string; previous: string; next: string; title: string; zone: string }) {
  return (
    <Toolbar label="Dates" end={
      <Row>
        <ButtonGroup label="View">{VIEWS.map((view) => <LinkButton key={view.href} href={`${view.href}?date=${day}`} aria-current={view.href === path ? "page" : undefined} variant={view.href === path ? "primary" : "secondary"}>{view.label}</LinkButton>)}</ButtonGroup>
        <LinkButton href={`/calendar/events/new?date=${day}`} icon="plus">New event</LinkButton>
      </Row>
    }>
      <ButtonGroup label="Move">
        <LinkButton href={`${path}?date=${previous}`} icon="chevron-left" aria-label="Earlier" />
        <LinkButton href={path}>Today</LinkButton>
        <LinkButton href={`${path}?date=${next}`} icon="chevron-right" aria-label="Later" />
      </ButtonGroup>
      <div>
        <h2 style={{ margin: 0 }}>{title}</h2>
        <div className="ui-muted">{zoneName(zone)}, {offsetLabel(new Date(), zone)}</div>
      </div>
    </Toolbar>
  );
}

/** Which colour is which calendar, with the hidden ones named. */
export function Legend({ calendars }: { calendars: CalendarRow[] }) {
  if (calendars.length < 2) return null;
  const hidden = calendars.filter((calendar) => !calendar.visible).length;
  return (
    <Row gap={4}>
      {calendars.filter((calendar) => calendar.visible).map((calendar) => <span key={calendar.id} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><ColorDot color={calendar.color} />{calendar.name}</span>)}
      {hidden > 0 && <Link href="/calendar/calendars" className="ui-muted">{hidden} hidden</Link>}
    </Row>
  );
}

export function EmptyCalendar({ sandbox }: { sandbox: boolean }) {
  return (
    <EmptyState icon="calendar" title="Your calendar is empty" description="Add an event, bring in a file from another calendar, or let people book time with you."
      action={<Row justify="center"><LinkButton href="/calendar/events/new" variant="primary" icon="plus">New event</LinkButton><LinkButton href="/calendar/import" icon="upload">Import a file</LinkButton>{sandbox && <SampleButton />}</Row>} />
  );
}

const HOUR = 48;
export function TimeGrid({ all, days, zone, today, nowMinutes }: { all: EventOccurrence[]; days: string[]; zone: string; today: string; nowMinutes: number }) {
  const top = bars(all, days, zone);
  const columns = days.map((day) => blocks(all, day, zone));
  const { first, last } = hourRange(columns);
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  return (
    <div className={styles.frame} tabIndex={0} role="region" aria-label="Calendar">
      <div className={cx(styles.week, days.length === 1 && styles.single)} style={{ "--days": days.length } as CSSProperties}>
        <div className={styles.corner} />
        {days.map((day) => (
          <Link key={day} href={`/calendar/day?date=${day}`} className={cx(styles.head, day === today && styles.today)} aria-label={`${dayLabel(day)}${day === today ? ", today" : ""}`}>
            {weekdayName(day)}<strong>{dayNumber(day)}</strong>
          </Link>
        ))}
        {top.length > 0 && <div className={cx(styles.topLabel, styles.corner)}>All day</div>}
        {top.length > 0 && (
          <div className={styles.top}>
            {top.map((bar) => <Link key={bar.key} href={bar.href} className={cx(styles.item, color(bar.color), bar.tentative && styles.maybe)} style={{ gridColumn: `${bar.column + 1} / span ${bar.span}`, gridRow: bar.row + 1 }} aria-label={label(bar)}>{bar.before && "… "}{bar.title}{bar.after && " …"}</Link>)}
          </div>
        )}
        <div className={styles.hours} aria-hidden="true">{hours.map((hour) => <div key={hour} className={styles.hour}>{minutesToClock(hour * 60)}</div>)}</div>
        {columns.map((column, index) => (
          <div key={days[index]} className={styles.column} style={{ height: hours.length * HOUR }}>
            {hours.map((hour) => <Link key={hour} prefetch={false} tabIndex={-1} aria-hidden="true" className={styles.slot} style={{ top: (hour - first) * HOUR }} href={`/calendar/events/new?date=${days[index]}&time=${minutesToClock(hour * 60)}`} />)}
            {column.map((block) => (
              <Link key={block.key} href={block.href} className={cx(styles.item, color(block.color), block.tentative && styles.maybe, block.to - block.from < 40 && styles.short)} aria-label={label(block)}
                style={{ top: ((block.from - first * 60) / 60) * HOUR, height: Math.max(18, ((block.to - block.from) / 60) * HOUR), left: `calc(${(block.lane / block.lanes) * 100}% + 2px)`, width: `calc(${100 / block.lanes}% - 6px)` }}>
                {block.to - block.from >= 40 && <span className={styles.time}>{block.time}</span>}{block.title}
              </Link>
            ))}
            {days[index] === today && nowMinutes >= first * 60 && nowMinutes <= last * 60 && <div className={styles.now} style={{ top: ((nowMinutes - first * 60) / 60) * HOUR }} aria-hidden="true" />}
          </div>
        ))}
      </div>
    </div>
  );
}

const PER_CELL = 4;
export function MonthView({ all, days, month, zone, today }: { all: EventOccurrence[]; days: string[]; month: string; zone: string; today: string }) {
  const items = all.map((one) => toItem(one, zone));
  return (
    <div className={styles.frame}>
      <div className={styles.month}>{days.slice(0, 7).map((day) => <div key={day} className={styles.weekday}>{weekdayName(day)}</div>)}</div>
      <div className={styles.month}>
        {days.map((day) => {
          const here = items.filter((item) => item.firstDay <= day && item.lastDay >= day).sort((a, b) => Number(a.time !== null) - Number(b.time !== null) || (a.time ?? "").localeCompare(b.time ?? ""));
          const shown = here.length > PER_CELL ? here.slice(0, PER_CELL - 1) : here;
          return (
            <div key={day} className={cx(styles.cell, day.slice(0, 7) !== month && styles.other)}>
              <Link href={`/calendar/day?date=${day}`} className={cx(styles.date, day === today && styles.isToday)} aria-label={`${dayLabel(day)}${day === today ? ", today" : ""}, ${here.length} ${here.length === 1 ? "event" : "events"}`}>{dayNumber(day)}</Link>
              {here.length > 0 && <span className={styles.count} aria-hidden="true">{here.length}</span>}
              {shown.map((item) => <Link key={item.key} href={item.href} className={cx(styles.item, color(item.color), item.tentative && styles.maybe)} aria-label={label(item)}>{item.time && item.firstDay === day ? `${item.time} ` : ""}{item.title}</Link>)}
              {here.length > shown.length && <Link href={`/calendar/day?date=${day}`} className={styles.more}>{here.length - shown.length} more</Link>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function AgendaView({ all, days, zone, today }: { all: EventOccurrence[]; days: string[]; zone: string; today: string }) {
  const items = all.map((one) => toItem(one, zone));
  const filled = days.map((day) => ({ day, here: items.filter((item) => item.firstDay <= day && item.lastDay >= day) })).filter(({ here }) => here.length > 0);
  return (
    <div>
      {filled.map(({ day, here }) => (
        <section key={day} className={styles.day} aria-label={dayLabel(day)}>
          <h2 style={{ margin: 0, fontSize: "var(--text-md)" }}>{dayLabel(day, false)}{day === today && <span className="ui-muted"> today</span>}</h2>
          <div>
            {here.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? "")).map((item) => (
              <Link key={item.key} href={item.href} className={styles.row}>
                <ColorDot color={item.color} />
                <span className="ui-muted">{item.time === null ? "All day" : item.firstDay < day ? "Continues" : item.clock}</span>
                <span>{item.title}{item.tentative && <span className="ui-muted"> (not confirmed)</span>}{item.location && <span className="ui-muted"> · {item.location}</span>}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
export const monthTitle = (day: string) => `${MONTH_LONG[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
