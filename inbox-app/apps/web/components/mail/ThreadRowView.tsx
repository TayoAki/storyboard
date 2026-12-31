"use client";

import { useSyncExternalStore, type CSSProperties } from "react";
import { Badge, Icon, IconButton, Tooltip } from "@/components/ui";
import { useMailRights } from "./Rights";
import { senderNames, type MailView, type ThreadRow } from "./types";

export type Density = "comfortable" | "compact";
export const ROW_HEIGHT: Record<Density, number> = { comfortable: 68, compact: 40 };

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

const ONE_LINE: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };
const stop = (event: { stopPropagation(): void }) => event.stopPropagation();

type Props = {
  row: ThreadRow;
  density: Density;
  view: MailView;
  selected: boolean;
  onSelect: (row: ThreadRow, range: boolean) => void;
  onStar: (row: ThreadRow) => void;
};

/** One conversation in the list. Exactly ROW_HEIGHT tall: every text is cut with an ellipsis. */
export function ThreadRowView({ row, density, view, selected, onSelect, onStar }: Props) {
  const { act } = useMailRights();
  const hydrated = useHydrated();
  const when = shortDate(row.latestAt, hydrated ? new Date() : new Date(row.latestAt), hydrated ? undefined : "UTC");
  const who = view === "sent" || view === "drafts" ? `To: ${senderNames(row.participants)}` : senderNames(row.participants);
  const weight = row.unread ? 700 : 400;
  const markers = (
    <>
      {row.unread && <span className="ui-sr-only">Unread. </span>}
      {row.messageCount > 1 && <span className="ui-muted" style={{ flex: "none" }} title={`${row.messageCount} messages`}>{row.messageCount}</span>}
      {row.hasDraft && <Badge tone="warn" style={{ flex: "none" }}>Draft</Badge>}
      {row.acted && (
        <Tooltip content={MARKER[row.acted].text}>
          <span style={{ flex: "none", display: "inline-flex", color: MARKER[row.acted].color }}>
            <Icon name={row.acted === "scheduled" ? "clock" : "zap"} size={14} label={MARKER[row.acted].text} />
          </span>
        </Tooltip>
      )}
    </>
  );
  const labels = row.labels.length > 0 && (
    <span className="mail-row-labels" style={{ gap: 4, flex: "none", maxWidth: "45%", overflow: "hidden" }}>
      {row.labels.slice(0, 2).map((label) => (
        <Badge key={label} tone="info" style={{ ...ONE_LINE, maxWidth: 110, display: "inline-block" }}>{label}</Badge>
      ))}
      {row.labels.length > 2 && <Badge title={row.labels.slice(2).join(", ")}>+{row.labels.length - 2}</Badge>}
    </span>
  );
  const controls = (
    <>
      {act && <><input
        type="checkbox"
        aria-label={`Select the conversation “${row.subject || "(no subject)"}”`}
        checked={selected}
        onChange={() => {}}
        onClick={(event) => {
          stop(event);
          onSelect(row, event.shiftKey);
        }}
        style={{ width: 16, height: 16, flex: "none", accentColor: "var(--accent-solid)", cursor: "pointer" }}
      />
      <span onClick={stop} style={{ flex: "none", display: "inline-flex", color: row.starred ? "var(--warn)" : "var(--field-line)" }}>
        <IconButton icon="star" size="sm" label={row.starred ? "Starred. Remove the star" : "Star"} aria-pressed={row.starred} onClick={() => onStar(row)} style={{ color: "inherit" }} />
      </span></>}
      <span aria-hidden="true" style={{ flex: "none", width: 8, height: 8, borderRadius: "50%", background: row.unread ? "var(--accent)" : "transparent" }} />
    </>
  );

  if (density === "compact") {
    return (
      <>
        {controls}
        <span style={{ ...ONE_LINE, flex: "0 0 clamp(90px, 22%, 190px)", fontWeight: weight }}>{who}</span>
        {markers}
        <span style={{ ...ONE_LINE, flex: 1 }}>
          <span style={{ fontWeight: weight }}>{row.subject || "(no subject)"}</span>
          <span style={{ color: "var(--muted)" }}> — {row.snippet}</span>
        </span>
        {labels}
        <span className="ui-muted" style={{ flex: "none", fontWeight: weight }}>{when}</span>
      </>
    );
  }
  return (
    <>
      {controls}
      <span style={{ flex: 1, minWidth: 0, display: "grid", gap: 2 }}>
        <span style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", minWidth: 0 }}>
          <span style={{ ...ONE_LINE, flex: 1, fontWeight: weight }}>{who}</span>
          {markers}
          <span className="ui-muted" style={{ flex: "none", fontWeight: weight }}>{when}</span>
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: "var(--s-2)", minWidth: 0, fontSize: "var(--text-sm)" }}>
          <span style={{ ...ONE_LINE, flex: 1 }}>
            <span style={{ fontWeight: row.unread ? 600 : 400 }}>{row.subject || "(no subject)"}</span>
            <span style={{ color: "var(--muted)" }}> — {row.snippet}</span>
          </span>
          {labels}
        </span>
      </span>
    </>
  );
}
