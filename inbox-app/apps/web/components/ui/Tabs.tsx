"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon } from "./Icon";

export type TabItem = { id: string; label: ReactNode; content: ReactNode; disabled?: boolean };
export type TabsProps = {
  items: TabItem[];
  /** The selected tab's id. Omit (with defaultValue) to let the component keep it. */
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  /** Names the set of tabs for screen readers. */
  label: string;
  className?: string;
};

/** Tabs that switch between panels on one screen. Left/Right arrows, Home and End move between tabs. */
export function Tabs({ items, value, defaultValue, onChange, label, className }: TabsProps) {
  const [inner, setInner] = useState(defaultValue ?? items[0]?.id);
  const selected = value ?? inner;
  const base = useId();
  const list = useRef<HTMLDivElement>(null);
  const select = (id: string) => {
    if (value === undefined) setInner(id);
    onChange?.(id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const enabled = items.filter((item) => !item.disabled);
    const index = enabled.findIndex((item) => item.id === selected);
    const to = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? enabled.length - 1 : null;
    if (to === null) return;
    event.preventDefault();
    const next = enabled[(to + enabled.length) % enabled.length];
    if (!next) return;
    select(next.id);
    list.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next.id)}"]`)?.focus();
  };
  const active = items.find((item) => item.id === selected);
  return (
    <div className={cx("ui-tabs", className)}>
      <div ref={list} className="ui-tablist" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            data-tab={item.id}
            id={`${base}-tab-${item.id}`}
            aria-selected={item.id === selected}
            aria-controls={`${base}-panel-${item.id}`}
            tabIndex={item.id === selected ? 0 : -1}
            disabled={item.disabled}
            className="ui-tab"
            onClick={() => select(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {active && (
        <div className="ui-tabpanel" role="tabpanel" id={`${base}-panel-${active.id}`} aria-labelledby={`${base}-tab-${active.id}`} tabIndex={0}>
          {active.content}
        </div>
      )}
    </div>
  );
}

export type CollapsibleProps = {
  title: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  /** Controlled form: pass open and onToggle together. */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  /** Shown at the right of the header, for example a Badge. */
  meta?: ReactNode;
  className?: string;
};

/** A heading that shows or hides the content under it. */
export function Collapsible({ title, children, defaultOpen = false, open, onToggle, meta, className }: CollapsibleProps) {
  const [inner, setInner] = useState(defaultOpen);
  const isOpen = open ?? inner;
  const id = useId();
  return (
    <div className={cx("ui-collapsible", isOpen && "ui-collapsible-open", className)}>
      <button
        type="button"
        className="ui-collapsible-head"
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={() => {
          if (open === undefined) setInner(!isOpen);
          onToggle?.(!isOpen);
        }}
      >
        <Icon name="chevron-right" size={16} className="ui-collapsible-arrow" />
        <span className="ui-grow">{title}</span>
        {meta}
      </button>
      <div id={id} className="ui-collapsible-body" hidden={!isOpen}>
        {children}
      </div>
    </div>
  );
}

export type AccordionProps = {
  items: { id: string; title: ReactNode; content: ReactNode; meta?: ReactNode }[];
  /** Allow several sections open at once. Default: opening one closes the others. */
  multiple?: boolean;
  defaultOpen?: string[];
  className?: string;
};

/** A stack of Collapsible sections inside one border. */
export function Accordion({ items, multiple, defaultOpen = [], className }: AccordionProps) {
  const [openIds, setOpenIds] = useState(defaultOpen);
  return (
    <div className={cx("ui-accordion", className)}>
      {items.map((item) => (
        <Collapsible
          key={item.id}
          title={item.title}
          meta={item.meta}
          open={openIds.includes(item.id)}
          onToggle={(next) => setOpenIds((current) => (next ? (multiple ? [...current, item.id] : [item.id]) : current.filter((id) => id !== item.id)))}
        >
          {item.content}
        </Collapsible>
      ))}
    </div>
  );
}
