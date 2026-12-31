"use client";

import { useMemo, useState, type ReactNode } from "react";
import { cx } from "./cx";
import { EmptyState, Skeleton } from "./Feedback";
import { Icon } from "./Icon";

export type SortState = { key: string; direction: "asc" | "desc" };

export type Column<Row> = {
  /** Unique id of the column. Also the property read from the row when `cell` is not given. */
  key: string;
  header: ReactNode;
  /** What to draw in the cell. Default: the row's `key` property as text. */
  cell?: (row: Row) => ReactNode;
  /** Makes the header a sort button. */
  sortable?: boolean;
  /** The value to sort by. Default: the row's `key` property. */
  sortValue?: (row: Row) => string | number | Date | null | undefined;
  align?: "left" | "right" | "center";
  /** CSS width, for example 120 or "30%". */
  width?: number | string;
  /** Keep the cell on one line. */
  nowrap?: boolean;
};

export type TableProps<Row> = {
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** Describes the table for screen readers (not shown). */
  caption: string;
  /** Buttons or a menu for each row, shown in a last column. */
  rowActions?: (row: Row) => ReactNode;
  /** Draws placeholder rows instead of data. */
  loading?: boolean;
  /** Shown instead of rows when there are none. Pass an <EmptyState compact />. */
  empty?: ReactNode;
  /** Initial sort when the table sorts itself. */
  defaultSort?: SortState;
  /** Controlled sort: pass both to sort on the server instead. Rows are then shown in the order given. */
  sort?: SortState | null;
  onSortChange?: (sort: SortState) => void;
  onRowClick?: (row: Row) => void;
  dense?: boolean;
  className?: string;
};

function compare(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/**
 * A data table: sortable headers, per-row actions, loading and empty states.
 * Scrolls sideways on its own when the screen is too narrow, so the page never does.
 */
export function Table<Row>({ columns, rows, rowKey, caption, rowActions, loading, empty, defaultSort, sort, onSortChange, onRowClick, dense, className }: TableProps<Row>) {
  const [inner, setInner] = useState<SortState | null>(defaultSort ?? null);
  const controlled = sort !== undefined;
  const active = controlled ? sort : inner;

  const sorted = useMemo(() => {
    if (controlled || !active) return rows;
    const column = columns.find((item) => item.key === active.key);
    if (!column) return rows;
    const read = column.sortValue ?? ((row: Row) => (row as Record<string, unknown>)[column.key]);
    const flip = active.direction === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => flip * compare(read(a), read(b)));
  }, [rows, columns, active, controlled]);

  const toggle = (key: string) => {
    const next: SortState = { key, direction: active?.key === key && active.direction === "asc" ? "desc" : "asc" };
    if (!controlled) setInner(next);
    onSortChange?.(next);
  };

  const span = columns.length + (rowActions ? 1 : 0);
  return (
    <div className={cx("ui-table-wrap", className)} role="region" aria-label={caption} tabIndex={0}>
      <table className={cx("ui-table", dense && "ui-table-dense")} aria-busy={loading || undefined}>
        <caption className="ui-sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const direction = active?.key === column.key ? active.direction : null;
              return (
                <th key={column.key} scope="col" style={{ width: column.width, textAlign: column.align }} aria-sort={column.sortable ? (direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none") : undefined}>
                  {column.sortable ? (
                    <button type="button" className="ui-th-sort" onClick={() => toggle(column.key)}>
                      {column.header}
                      <Icon name={direction === "asc" ? "chevron-up" : direction === "desc" ? "chevron-down" : "sort"} size={14} className={direction ? undefined : "ui-th-idle"} />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
            {rowActions && (
              <th scope="col" className="ui-td-actions">
                <span className="ui-sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 4 }, (_, index) => (
              <tr key={index}>
                {Array.from({ length: span }, (_, cell) => (
                  <td key={cell}>
                    <Skeleton width={cell === 0 ? "70%" : "50%"} />
                  </td>
                ))}
              </tr>
            ))}
          {!loading && sorted.length === 0 && (
            <tr>
              <td colSpan={span} className="ui-td-empty">
                {empty ?? <EmptyState compact title="Nothing to show" />}
              </td>
            </tr>
          )}
          {!loading &&
            sorted.map((row) => (
              <tr key={rowKey(row)} className={onRowClick ? "ui-tr-click" : undefined} onClick={onRowClick ? () => onRowClick(row) : undefined}>
                {columns.map((column) => (
                  <td key={column.key} style={{ textAlign: column.align }} className={column.nowrap ? "ui-nowrap" : undefined}>
                    {column.cell ? column.cell(row) : String((row as Record<string, unknown>)[column.key] ?? "")}
                  </td>
                ))}
                {rowActions && (
                  <td className="ui-td-actions" onClick={(event) => event.stopPropagation()}>
                    <div className="ui-row ui-justify-end">{rowActions(row)}</div>
                  </td>
                )}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
