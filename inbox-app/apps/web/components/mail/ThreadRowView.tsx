"use client";

import { useSyncExternalStore } from "react";
import { Badge, Icon, IconButton, Tooltip } from "@/components/ui";
import { RowCode } from "./CodeButton";
import { LabelChip } from "./LabelChip";
import { rowCode } from "./quiet-row";
import { useMailRights } from "./Rights";
import { senderNames, type MailAction, type MailView, type ThreadRow } from "./types";

export type Density = "comfortable" | "compact";
/** How tall a row is: one line across the whole screen, or two lines in the narrow list beside an open conversation. */
export const rowHeight = (density: Density, wide: boolean) => (wide ? { comfortable: 40, compact: 32 } : { comfortable: 62, compact: 36 })[density];

const MARKER: Record<NonNullable<ThreadRow["acted"]>, { text: string; color: string }> = {
  waiting: { text: "A rule wants to act on this and is waiting for your approval", color: "var(--warn)" },
  failed: { text: "Something a rule tried on this conversation failed", color: "var(--bad)" },
  done: { text: "A rule acted on this conversation", color: "var(--accent)" },
  scheduled: { text: "A rule will act on this conversation later", color: "var(--muted)" },
};

const noop = () => () => {};
/** False on the server and during the first browser render, so dates start in UTC and then switch to the reader's time zone. */
export const useHydrated = () => useSyncExternalStore(noop, () => true, () => false);

/** Making a date formatter is slow, and a scrolling list needs several per row: keep them. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function format(date: Date, locale: string, options: Intl.DateTimeFormatOptions): string {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) formatters.set(key, (formatter = new Intl.DateTimeFormat(locale, options)));
  return formatter.format(date);
}

/** "14:05" today, "12 Dec" this year, "12 Dec 2025" before that. */
export function shortDate(iso: string, now: Date, timeZone?: string): string {
  const date = new Date(iso);
  const day = (value: Date) => format(value, "en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const today = day(now);
  const that = day(date);
  if (that === today) return format(date, "en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
  return format(date, "en-GB", { timeZone, day: "numeric", month: "short", ...(that.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}

/** The heading a conversation stands under: "Today", "Yesterday", "Last 7 days", "Earlier this month", "November", "November 2025". */
export function dateSection(iso: string, now: Date, timeZone?: string): string {
  const date = new Date(iso);
  const day = (value: Date) => format(value, "en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const today = day(now);
  const that = day(date);
  const ago = Math.round((Date.parse(today) - Date.parse(that)) / 86_400_000);
  if (ago <= 0) return "Today";
  if (ago === 1) return "Yesterday";
  if (ago < 7) return "Last 7 days";
  if (that.slice(0, 7) === today.slice(0, 7)) return "Earlier this month";
  return format(date, "en-GB", { timeZone, month: "long", ...(that.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}

const stop = (event: { stopPropagation(): void }) => event.stopPropagation();

type Props = {
  row: ThreadRow;
  density: Density;
  view: MailView;
  /** One line across the whole screen, or a narrow list beside the open conversation. */
  wide: boolean;
  selected: boolean;
  /** One of those in the open row for newsletters and notices. */
  inside?: boolean;
  onSelect: (row: ThreadRow, range: boolean) => void;
  onStar: (row: ThreadRow) => void;
  onAct: (row: ThreadRow, action: MailAction) => void;
  onSnooze: (row: ThreadRow) => void;
};

/** One conversation in the list. Exactly as tall as `rowHeight` says: every text is cut with an ellipsis. */
export function ThreadRowView({ row, density, view, wide, selected, inside, onSelect, onStar, onAct, onSnooze }: Props) {
  const { act } = useMailRights();
  const hydrated = useHydrated();
  const when = shortDate(row.latestAt, hydrated ? new Date() : new Date(row.latestAt), hydrated ? undefined : "UTC");
  const who = `${view === "sent" || view === "drafts" ? "To: " : ""}${senderNames(row.participants)}`;
  const subject = row.subject || "(no subject)";
  const check = act && (
    <input
      type="checkbox" className="mail-row-check" checked={selected} onChange={() => {}}
      aria-label={`Select the conversation “${subject}”`}
      onClick={(event) => {
        stop(event);
        onSelect(row, event.shiftKey);
      }}
    />
  );
  const code = view === "trash" || view === "sent" || view === "drafts" ? null : rowCode(row);
  const codeButton = code && <RowCode code={code} />;
  const dot = <span className="mail-row-dot">{row.unread && <span className="ui-sr-only">Unread. </span>}</span>;
  const name = (
    <span className="mail-row-who">
      {row.hasDraft && <span className="mail-row-draft">Draft </span>}
      {who}
      {row.messageCount > 1 && <span className="mail-row-count" title={`${row.messageCount} messages`}> {row.messageCount}</span>}
    </span>
  );
  const labels = row.labels.length > 0 && (
    <span className="mail-row-labels">
      {row.labels.slice(0, 2).map((label) => <LabelChip key={label} name={label} />)}
      {row.labels.length > 2 && <Badge title={row.labels.slice(2).join(", ")}>+{row.labels.length - 2}</Badge>}
    </span>
  );
  const text = <span className="mail-row-text"><span className="mail-row-subject">{subject}</span>{row.snippet && <span className="mail-row-snippet"> {row.snippet}</span>}</span>;
  const marks = (
    <>
      {row.starred && <span className="mail-row-star"><Icon name="star" size={14} label="Starred" /></span>}
      {row.acted && <Tooltip content={MARKER[row.acted].text}><span className="mail-row-acted" style={{ color: MARKER[row.acted].color }}><Icon name={row.acted === "scheduled" ? "clock" : "zap"} size={14} label={MARKER[row.acted].text} /></span></Tooltip>}
    </>
  );
  // For the mouse only: the keyboard has a shortcut for each, and the open conversation has them as buttons.
  const quick = act && (
    <span className="mail-row-quick" onClick={stop}>
      <IconButton tabIndex={-1} size="sm" icon="star" label={row.starred ? "Remove star" : "Star"} onClick={() => onStar(row)} />
      <IconButton tabIndex={-1} size="sm" icon={row.unread ? "eye" : "mail"} label={row.unread ? "Mark read" : "Mark unread"} onClick={() => onAct(row, { op: row.unread ? "mark_read" : "mark_unread" })} />
      {view === "inbox" && <IconButton tabIndex={-1} size="sm" icon="clock" label="Snooze" onClick={() => onSnooze(row)} />}
      {view === "trash"
        ? <IconButton tabIndex={-1} size="sm" icon="undo" label="Put back" onClick={() => onAct(row, { op: "untrash" })} />
        : view === "archived"
        ? <IconButton tabIndex={-1} size="sm" icon="inbox" label="Move to inbox" onClick={() => onAct(row, { op: "unarchive" })} />
        : view !== "sent" && view !== "drafts" && <IconButton tabIndex={-1} size="sm" icon="archive" label="Archive" onClick={() => onAct(row, { op: "archive" })} />}
      {view !== "trash" && view !== "drafts" && row.messageCount > 0 && <IconButton tabIndex={-1} size="sm" icon="trash" label="Delete" onClick={() => onAct(row, { op: "trash" })} />}
    </span>
  );
  const date = <span className="mail-row-when">{when}</span>;

  if (wide || density === "compact") {
    return (
      <span className={inside ? "mail-row mail-row-inside" : "mail-row"} data-wide={wide || undefined} data-unread={row.unread || undefined}>
        {check}{dot}{name}
        <span className="mail-row-what">{codeButton}{wide && labels}{text}</span>
        <span className="mail-row-end">{wide && marks}{date}</span>
        {quick}
      </span>
    );
  }
  return (
    <span className={inside ? "mail-row mail-row-inside" : "mail-row"} data-unread={row.unread || undefined}>
      {check}{dot}
      <span className="mail-row-lines">
        <span className="mail-row-line">{name}<span className="mail-row-end">{marks}{date}</span></span>
        <span className="mail-row-line">{codeButton}{text}</span>
      </span>
      {quick}
    </span>
  );
}
