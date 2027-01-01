"use client";

import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { moveIndex, scrollToShow, windowRange } from "./list-logic";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export type VirtualListProps<Row> = {
  rows: Row[];
  rowKey: (row: Row, index: number) => string;
  /** Draws one row. `active` is true for the highlighted row. Keep rows `rowHeight` tall. */
  renderRow: (row: Row, state: { index: number; active: boolean; selected: boolean }) => ReactNode;
  /** Every row has this height in pixels: that is what keeps scrolling smooth at any length. */
  rowHeight: number;
  /** Height of the list box: pixels, or any CSS length. Default "100%" (fills its parent, which must have a height). */
  height?: number | string;
  /** Names the list for screen readers. */
  label: string;
  /** The highlighted row. Omit to let the list keep it. */
  activeIndex?: number;
  onActiveChange?: (index: number) => void;
  /** Enter, or a click, on a row. */
  onActivate?: (row: Row, index: number) => void;
  /** Marks rows as selected (aria-selected). */
  isSelected?: (row: Row, index: number) => boolean;
  /** Space on the highlighted row: toggle its selection. */
  onToggleSelect?: (row: Row, index: number) => void;
  /** Called when the last rows come into view: load the next page. */
  onEndReached?: () => void;
  /** The heading a row belongs under ("Today"). Shown above the first row of each run of the same heading. */
  sectionOf?: (row: Row) => string;
  /** Shown instead of the list when there are no rows. */
  empty?: ReactNode;
  /** Extra rows drawn above and below the visible ones. Default 6. */
  overscan?: number;
  className?: string;
};

const SECTION_HEIGHT = 32;

/**
 * A long list that only draws the rows in view, so thousands of rows scroll
 * as smoothly as twenty. One tab stop: Up/Down, Page Up/Down, Home and End
 * move the highlight, Enter opens the row, Space selects it.
 */
export function VirtualList<Row>({ rows, rowKey, renderRow, rowHeight, height = "100%", label, activeIndex, onActiveChange, onActivate, isSelected, onToggleSelect, onEndReached, sectionOf, empty, overscan = 6, className }: VirtualListProps<Row>) {
  const box = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(typeof height === "number" ? height : 480);
  const [inner, setInner] = useState(0);
  const base = useId();
  const active = Math.min(activeIndex ?? inner, Math.max(0, rows.length - 1));
  const setActive = (index: number) => {
    if (activeIndex === undefined) setInner(index);
    onActiveChange?.(index);
  };

  useIsoLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setViewport(element.clientHeight || 480);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const bands = useMemo(() => {
    const names = sectionOf ? rows.map(sectionOf) : [];
    return { at: names.flatMap((name, index) => (name && name !== names[index - 1] ? [index] : [])), height: SECTION_HEIGHT };
  }, [rows, sectionOf]);
  const range = windowRange(scrollTop, viewport, rowHeight, rows.length, overscan, bands);

  // Tell the caller when the end is near, once per list length.
  const reached = useRef(-1);
  useEffect(() => {
    if (!onEndReached || rows.length === 0 || range.end < rows.length || reached.current === rows.length) return;
    reached.current = rows.length;
    onEndReached();
  }, [range.end, rows.length, onEndReached]);

  // Keep the highlighted row in view when it changes from outside (controlled use).
  // When the rows change height (another density, a narrower list), the place in the list stays the same.
  const shown = useRef({ active, rowHeight });
  useEffect(() => {
    const before = shown.current;
    if (before.active === active && before.rowHeight === rowHeight) return;
    shown.current = { active, rowHeight };
    const element = box.current;
    if (element) element.scrollTop = scrollToShow(active, element.scrollTop * (rowHeight / before.rowHeight), element.clientHeight, rowHeight, bands);
  }, [active, rowHeight, bands]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return; // a key pressed inside a row's own button or link
    const row = rows[active];
    if (event.key === "Enter" && row !== undefined && onActivate) {
      event.preventDefault();
      onActivate(row, active);
      return;
    }
    if (event.key === " " && row !== undefined && onToggleSelect) {
      event.preventDefault();
      onToggleSelect(row, active);
      return;
    }
    const page = Math.max(1, Math.floor(viewport / rowHeight) - 1);
    const next = moveIndex(event.key, active, rows.length, page);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
  };

  if (rows.length === 0 && empty) return <div className={cx("ui-vlist ui-vlist-empty", className)} style={{ height }}>{empty}</div>;

  const visible = rows.slice(range.start, range.end);
  return (
    <div
      ref={box}
      className={cx("ui-vlist", className)}
      style={{ height }}
      role="listbox"
      aria-label={label}
      aria-multiselectable={isSelected ? true : undefined}
      aria-activedescendant={rows.length ? `${base}-${active}` : undefined}
      tabIndex={0}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onKeyDown={onKeyDown}
    >
      <div className="ui-vlist-sizer" style={{ height: range.total }}>
        <div className="ui-vlist-window" style={{ transform: `translateY(${range.offset}px)` }}>
          {visible.map((row, at) => {
            const index = range.start + at;
            const selected = isSelected?.(row, index) ?? false;
            const style: CSSProperties = { height: rowHeight };
            return (
              <Fragment key={rowKey(row, index)}>
              {bands.at.includes(index) && <div className="ui-vlist-section" style={{ height: SECTION_HEIGHT }} aria-hidden="true">{sectionOf!(row)}</div>}
              <div
                id={`${base}-${index}`}
                role="option"
                aria-selected={isSelected ? selected : index === active}
                aria-posinset={index + 1}
                aria-setsize={rows.length}
                data-active={index === active || undefined}
                className="ui-vlist-row"
                style={style}
                onClick={() => {
                  setActive(index);
                  onActivate?.(row, index);
                }}
              >
                {renderRow(row, { index, active: index === active, selected })}
              </div>
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}
