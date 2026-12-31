import type { HTMLAttributes, ReactNode } from "react";
import { Button, LinkButton } from "./Button";
import { cx } from "./cx";
import { EmptyState, type Tone } from "./Feedback";
import { Icon, type IconName } from "./Icon";

export type SimpleTableProps = {
  /** Describes the table for screen readers (not shown). */
  caption: string;
  columns: { header: ReactNode; align?: "left" | "right" | "center"; width?: number | string }[];
  rows: { key: string; cells: ReactNode[] }[];
  empty?: ReactNode;
  dense?: boolean;
  className?: string;
};

/** A static table that a server component can render directly (no functions in its props). For sorting and row actions use Table. */
export function SimpleTable({ caption, columns, rows, empty, dense, className }: SimpleTableProps) {
  return (
    <div className={cx("ui-table-wrap", className)} role="region" aria-label={caption} tabIndex={0}>
      <table className={cx("ui-table", dense && "ui-table-dense")}>
        <caption className="ui-sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={index} scope="col" style={{ width: column.width, textAlign: column.align }}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="ui-td-empty">
                {empty ?? <EmptyState compact title="Nothing to show" />}
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, index) => (
                <td key={index} style={{ textAlign: columns[index]?.align }}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type DescriptionListProps = {
  items: { term: ReactNode; detail: ReactNode }[];
  /** "rows" puts each term beside its detail (stacked on phones); "stacked" always puts the term above. */
  layout?: "rows" | "stacked";
  className?: string;
};

/** Terms and their values, for detail views: "Trust level — Suggest only". */
export function DescriptionList({ items, layout = "rows", className }: DescriptionListProps) {
  return (
    <dl className={cx("ui-dl", `ui-dl-${layout}`, className)}>
      {items.map((item, index) => (
        <div key={index} className="ui-dl-item">
          <dt>{item.term}</dt>
          <dd>{item.detail}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One small "label value" pair for use inline, in a Row or a card's meta line. */
export function KeyValue({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cx("ui-kv", className)}>
      <span className="ui-muted">{label}</span> <span className="ui-kv-value">{children}</span>
    </span>
  );
}

export type StatCardProps = {
  label: ReactNode;
  /** The number, already formatted. */
  value: ReactNode;
  /** Change against the previous period, already formatted ("+12%"). */
  delta?: ReactNode;
  /** Whether the change is good, bad or neutral. Sets the colour and arrow of `delta`. */
  trend?: "up-good" | "up-bad" | "down-good" | "down-bad" | "flat";
  /** Small print under the value: the period or a caveat. */
  hint?: ReactNode;
  /** A Sparkline, drawn at the right. */
  chart?: ReactNode;
  className?: string;
};

/** One headline number with its label. Put several in a Grid. */
export function StatCard({ label, value, delta, trend = "flat", hint, chart, className }: StatCardProps) {
  const good = trend.endsWith("good");
  const arrow: IconName | null = trend.startsWith("up") ? "chevron-up" : trend.startsWith("down") ? "chevron-down" : null;
  return (
    <div className={cx("ui-card ui-stat", className)}>
      <div className="ui-grow">
        <div className="ui-stat-label">{label}</div>
        <div className="ui-stat-value">{value}</div>
        {(delta || hint) && (
          <div className="ui-stat-foot">
            {delta && (
              <span className={cx("ui-stat-delta", trend !== "flat" && (good ? "ui-stat-good" : "ui-stat-bad"))}>
                {arrow && <Icon name={arrow} size={14} label={trend.startsWith("up") ? "Up" : "Down"} />}
                {delta}
              </span>
            )}
            {hint && <span className="ui-muted">{hint}</span>}
          </div>
        )}
      </div>
      {chart && <div className="ui-stat-chart">{chart}</div>}
    </div>
  );
}

/** A vertical list of events, newest first. Wrap TimelineItem children. */
export function Timeline({ className, children, ...rest }: HTMLAttributes<HTMLOListElement>) {
  return (
    <ol className={cx("ui-timeline", className)} {...rest}>
      {children}
    </ol>
  );
}

export type TimelineItemProps = {
  title: ReactNode;
  /** When it happened: a DateTime or RelativeTime. */
  time?: ReactNode;
  /** Colours the marker. */
  tone?: Tone;
  icon?: IconName;
  /** Buttons at the right, for example Undo. */
  actions?: ReactNode;
  /** Detail under the title. */
  children?: ReactNode;
};

export function TimelineItem({ title, time, tone = "neutral", icon, actions, children }: TimelineItemProps) {
  return (
    <li className="ui-timeline-item">
      <span className={cx("ui-timeline-marker", `ui-tone-${tone}`)} aria-hidden="true">
        {icon && <Icon name={icon} size={12} />}
      </span>
      <div className="ui-timeline-main">
        <div className="ui-timeline-head">
          <div className="ui-grow">
            <span className="ui-timeline-title">{title}</span>
            {time && <span className="ui-muted ui-timeline-time">{time}</span>}
          </div>
          {actions && <div className="ui-row">{actions}</div>}
        </div>
        {children && <div className="ui-timeline-body">{children}</div>}
      </div>
    </li>
  );
}

export type PaginationProps = {
  /** Current page, starting at 1. */
  page: number;
  pageCount: number;
  /** Client-side paging: called with the new page. */
  onPageChange?: (page: number) => void;
  /** Server-side paging: returns the link for a page, for example (p) => `/senders?page=${p}`. Only from server components. */
  hrefFor?: (page: number) => string;
  /** Extra text such as "120 senders". */
  summary?: ReactNode;
  className?: string;
};

/** Previous / next with the page position. Renders nothing for a single page. */
export function Pagination({ page, pageCount, onPageChange, hrefFor, summary, className }: PaginationProps) {
  if (pageCount <= 1 && !summary) return null;
  const control = (target: number, label: string, icon: IconName, end?: boolean) => {
    const disabled = target < 1 || target > pageCount;
    const iconProps = end ? { iconEnd: icon } : { icon };
    if (hrefFor && !disabled) return <LinkButton size="sm" href={hrefFor(target)} {...iconProps}>{label}</LinkButton>;
    return <Button size="sm" disabled={disabled} onClick={onPageChange ? () => onPageChange(target) : undefined} {...iconProps}>{label}</Button>;
  };
  return (
    <nav className={cx("ui-pagination", className)} aria-label="Pages">
      <span className="ui-muted">
        {summary}
        {summary && pageCount > 1 && " · "}
        {pageCount > 1 && `Page ${page} of ${pageCount}`}
      </span>
      {pageCount > 1 && (
        <div className="ui-row">
          {control(page - 1, "Previous", "chevron-left")}
          {control(page + 1, "Next", "chevron-right", true)}
        </div>
      )}
    </nav>
  );
}

/** A block of preformatted text: an email body, JSON, a log. `wrap` (default) wraps long lines; turn it off to scroll sideways. */
export function CodeBlock({ children, wrap = true, actions, className, ...rest }: HTMLAttributes<HTMLPreElement> & { wrap?: boolean; actions?: ReactNode }) {
  return (
    <div className={cx("ui-code", className)}>
      {actions && <div className="ui-code-actions">{actions}</div>}
      <pre className={wrap ? "ui-code-wrap" : undefined} tabIndex={wrap ? undefined : 0} {...rest}>
        {children}
      </pre>
    </div>
  );
}
export const Pre = CodeBlock;

/** A keyboard key, for shortcut hints: <Kbd>J</Kbd>. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>;
}

/** A round badge with initials taken from a name or email address. The colour is picked from the name, so it stays the same. */
export function Avatar({ name, size = 32, className }: { name: string; size?: number; className?: string }) {
  const words = name.split("@")[0]!.split(/[\s._-]+/).filter(Boolean);
  const initials = ((words[0]?.[0] ?? "?") + (words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "")).toUpperCase();
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 4;
  return (
    <span className={cx("ui-avatar", `ui-avatar-${hash + 1}`, className)} style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} role="img" aria-label={name}>
      <span aria-hidden="true">{initials}</span>
    </span>
  );
}
