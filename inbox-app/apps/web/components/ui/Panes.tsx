"use client";

import { Fragment, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "./Button";
import { cx } from "./cx";
import { clampPane } from "./list-logic";

export type Pane = {
  id: string;
  /** Names the pane: read by screen readers, shown on the back button on phones. */
  title: string;
  content: ReactNode;
  /** Starting width in pixels. Leave it out on exactly one pane: that one takes the remaining width. */
  size?: number;
  /** Limits for dragging. Defaults 200 and 640. */
  minSize?: number;
  maxSize?: number;
};

export type SplitPanesProps = {
  /** Two or three panes, left to right: list, reader, side panel. */
  panes: Pane[];
  /** Names the whole layout for screen readers. */
  label: string;
  /** Phones show one pane at a time: this is the one showing. Omit to let the component keep it. */
  active?: string;
  onActiveChange?: (id: string) => void;
  /** Remembers the widths in this browser under this name. */
  storageKey?: string;
  /** Height of the layout. Default: the window height minus the page chrome. */
  height?: number | string;
  /** Below this width (of the layout itself) panes stack. Default 760. */
  stackBelow?: number;
  className?: string;
};

const DEFAULT_LIMITS = { min: 200, max: 640 };
const FLEX_MIN = 280;

/**
 * Side-by-side panes with draggable dividers (list / reader / side panel).
 * Dividers also move with the arrow keys; Home and End jump to the limits.
 * On a narrow screen the panes stack: one shows at a time, with a back button
 * to the pane before it; set `active` to move forward (for example when a row is opened).
 */
export function SplitPanes({ panes, label, active, onActiveChange, storageKey, height, stackBelow = 760, className }: SplitPanesProps) {
  const root = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState<Record<string, number>>(() => Object.fromEntries(panes.filter((pane) => pane.size !== undefined).map((pane) => [pane.id, pane.size!])));
  const [stacked, setStacked] = useState(false);
  const [inner, setInner] = useState(panes[0]?.id ?? "");
  const current = active ?? inner;
  const show = (id: string) => {
    if (active === undefined) setInner(id);
    onActiveChange?.(id);
  };

  // Saved widths apply after the first paint, so the server and the browser render the same thing first.
  useEffect(() => {
    if (!storageKey) return;
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(`ui-panes:${storageKey}`) ?? "null");
      if (saved && typeof saved === "object") setSizes((now) => ({ ...now, ...Object.fromEntries(Object.entries(saved as Record<string, unknown>).filter(([id, value]) => id in now && typeof value === "number")) as Record<string, number> }));
    } catch {
      // Unreadable or blocked storage: keep the defaults.
    }
  }, [storageKey]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setStacked(entry.contentRect.width < stackBelow));
    observer.observe(element);
    return () => observer.disconnect();
  }, [stackBelow]);

  const limitsOf = (pane: Pane) => ({ min: pane.minSize ?? DEFAULT_LIMITS.min, max: pane.maxSize ?? DEFAULT_LIMITS.max });
  const resize = (pane: Pane, size: number, save: boolean) => {
    const width = root.current?.clientWidth ?? 1200;
    const others = panes.filter((other) => other.id !== pane.id && other.size !== undefined).reduce((sum, other) => sum + (sizes[other.id] ?? other.size!), 0);
    const next = { ...sizes, [pane.id]: clampPane(size, limitsOf(pane), width, others + FLEX_MIN) };
    setSizes(next);
    if (save && storageKey) {
      try {
        localStorage.setItem(`ui-panes:${storageKey}`, JSON.stringify(next));
      } catch {
        // Storage can be blocked; the width still holds until the page reloads.
      }
    }
  };

  const flexAt = panes.findIndex((pane) => pane.size === undefined);
  const index = Math.max(0, panes.findIndex((pane) => pane.id === current));
  const style = { height: height ?? "calc(100dvh - 220px)" } as CSSProperties;

  if (stacked) {
    const pane = panes[index]!;
    const previous = panes[index - 1];
    return (
      <div ref={root} className={cx("ui-panes ui-panes-stacked", className)} style={style} role="group" aria-label={label}>
        {previous && (
          <div className="ui-panes-back">
            <Button size="sm" variant="ghost" icon="arrow-left" onClick={() => show(previous.id)}>
              {previous.title}
            </Button>
          </div>
        )}
        <section key={pane.id} className="ui-pane" aria-label={pane.title}>
          {pane.content}
        </section>
      </div>
    );
  }

  return (
    <div ref={root} className={cx("ui-panes", className)} style={style} role="group" aria-label={label}>
      {panes.map((pane, at) => {
        const fixed = pane.size !== undefined;
        // The divider sits between a sized pane and the flexible one: after panes left of it, before panes right of it.
        const before = fixed && flexAt !== -1 && at > flexAt;
        const divider = fixed ? <Divider key={`${pane.id}-divider`} pane={pane} size={sizes[pane.id] ?? pane.size!} limits={limitsOf(pane)} invert={before} onResize={(size, save) => resize(pane, size, save)} /> : null;
        return (
          <Fragment key={pane.id}>
            {before && divider}
            <section className={cx("ui-pane", !fixed && "ui-pane-flex")} style={fixed ? { width: sizes[pane.id] ?? pane.size, flex: "none" } : undefined} aria-label={pane.title}>
              {pane.content}
            </section>
            {!before && at < panes.length - 1 && divider}
          </Fragment>
        );
      })}
    </div>
  );
}

function Divider({ pane, size, limits, invert, onResize }: { pane: Pane; size: number; limits: { min: number; max: number }; invert: boolean; onResize: (size: number, save: boolean) => void }) {
  const drag = useRef<{ x: number; size: number } | null>(null);
  const latest = useRef(size);
  latest.current = size;
  const sign = invert ? -1 : 1;
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, size };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current) onResize(drag.current.size + sign * (event.clientX - drag.current.x), false);
  };
  const onPointerUp = () => {
    if (!drag.current) return;
    drag.current = null;
    onResize(latest.current, true);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 48 : 16;
    const next = event.key === "ArrowLeft" ? size - sign * step : event.key === "ArrowRight" ? size + sign * step : event.key === "Home" ? limits.min : event.key === "End" ? limits.max : null;
    if (next === null) return;
    event.preventDefault();
    onResize(next, true);
  };
  return (
    <div
      className="ui-pane-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${pane.title}`}
      aria-valuenow={Math.round(size)}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onDoubleClick={() => pane.size !== undefined && onResize(pane.size, true)}
    />
  );
}
