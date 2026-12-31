"use client";

import Link from "next/link";
import { cloneElement, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import { focusableIn, Portal, useAnchored, useEscape, useOutsidePress, type Placement } from "./layers";

// The trigger must be one element that accepts ref, onClick and aria props: a kit Button/IconButton or a native element.
type Trigger = ReactElement<Record<string, unknown>>;

export type MenuItem =
  | { type: "separator" }
  | { type: "label"; label: string }
  | {
      type?: "item";
      label: string;
      icon?: IconName;
      /** Runs when chosen. The menu closes afterwards. */
      onSelect?: () => void;
      /** Makes the item a link instead. */
      href?: string;
      danger?: boolean;
      disabled?: boolean;
      /** Set true/false to draw the item as one of a set of choices, with a tick on the chosen one. */
      checked?: boolean;
    };

export type DropdownMenuProps = { trigger: Trigger; items: MenuItem[]; placement?: Placement; label?: string };

/** A button that opens a list of actions. Arrow keys move, Enter chooses, Escape closes. */
export function DropdownMenu({ trigger, items, placement = "bottom-end", label }: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const style = useAnchored(anchor, menu, open, placement);
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) anchor.current?.focus();
  };
  useEscape(open, close);
  useOutsidePress(open, [anchor, menu], () => close(false));
  useEffect(() => {
    if (open) (menu.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu.current?.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])"))?.focus();
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    const options = Array.from(menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])") ?? []);
    const index = options.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      event.preventDefault();
      options[(to + options.length) % options.length]?.focus();
    };
    if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(options.length - 1);
    else if (event.key === "Tab") close(false);
    else if (event.key.length === 1 && /\S/.test(event.key)) options.find((option) => option.textContent?.trim().toLowerCase().startsWith(event.key.toLowerCase()))?.focus();
  };

  return (
    <>
      {cloneElement(trigger, {
        ref: anchor,
        "aria-haspopup": "menu",
        "aria-expanded": open,
        onClick: () => setOpen((value) => !value),
        onKeyDown: (event: KeyboardEvent) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        },
      })}
      {open && (
        <Portal>
          <div ref={menu} className="ui-floating ui-menu" role="menu" aria-label={label} style={style} onKeyDown={onKeyDown}>
            {items.map((item, index) => {
              if (item.type === "separator") return <div key={index} className="ui-menu-sep" role="separator" />;
              if (item.type === "label") return <div key={index} className="ui-menu-label">{item.label}</div>;
              const content = (
                <>
                  {item.checked !== undefined ? <Icon name={item.checked ? "check" : "dot"} size={16} style={{ visibility: item.checked ? "visible" : "hidden" }} /> : item.icon && <Icon name={item.icon} size={16} />}
                  <span>{item.label}</span>
                </>
              );
              const shared = {
                className: cx("ui-menu-item", item.danger && "ui-menu-item-danger"),
                role: item.checked !== undefined ? "menuitemradio" : "menuitem",
                "aria-checked": item.checked,
                "aria-disabled": item.disabled || undefined,
                tabIndex: -1,
              };
              const choose = () => {
                if (item.disabled) return;
                close();
                item.onSelect?.();
              };
              return item.href && !item.disabled ? (
                <Link key={index} href={item.href} {...shared} onClick={choose}>{content}</Link>
              ) : (
                <button key={index} type="button" {...shared} onClick={choose}>{content}</button>
              );
            })}
          </div>
        </Portal>
      )}
    </>
  );
}

export type PopoverProps = {
  trigger: Trigger;
  /** The panel's content, or a function that receives `close`. */
  children: ReactNode | ((close: () => void) => ReactNode);
  placement?: Placement;
  /** Accessible name of the panel. */
  label: string;
};

/** A small panel anchored to a button, for a few controls or extra detail. Closes on Escape or a press outside. */
export function Popover({ trigger, children, placement = "bottom-start", label }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const style = useAnchored(anchor, panel, open, placement);
  const close = () => {
    setOpen(false);
    anchor.current?.focus();
  };
  useEscape(open, close);
  useOutsidePress(open, [anchor, panel], () => setOpen(false));
  useEffect(() => {
    if (open && panel.current) (focusableIn(panel.current)[0] ?? panel.current).focus();
  }, [open]);
  return (
    <>
      {cloneElement(trigger, { ref: anchor, "aria-haspopup": "dialog", "aria-expanded": open, onClick: () => setOpen((value) => !value) })}
      {open && (
        <Portal>
          <div ref={panel} className="ui-floating ui-popover" role="dialog" aria-label={label} tabIndex={-1} style={style}>
            {typeof children === "function" ? children(close) : children}
          </div>
        </Portal>
      )}
    </>
  );
}

export type TooltipProps = { content: ReactNode; children: Trigger; placement?: Placement };

/** A short hint shown on hover and keyboard focus. Never put essential information only in a tooltip. */
export function Tooltip({ content, children, placement = "top" }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const style = useAnchored(anchor, tip, open, placement);
  const show = (delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(false);
  };
  useEscape(open, hide);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return (
    <>
      <span ref={anchor} className="ui-tooltip-anchor" onPointerEnter={() => show(350)} onPointerLeave={hide} onFocus={() => show(0)} onBlur={hide}>
        {cloneElement(children, { "aria-describedby": open ? id : undefined })}
      </span>
      {open && (
        <Portal>
          <div ref={tip} id={id} role="tooltip" className="ui-floating ui-tooltip" style={style}>
            {content}
          </div>
        </Portal>
      )}
    </>
  );
}
