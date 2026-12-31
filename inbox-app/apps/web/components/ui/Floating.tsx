"use client";

import Link from "next/link";
import { cloneElement, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type IconName } from "./Icon";
import { focusableIn, Portal, useAnchored, useEscape, useOutsidePress, usePresence, type Placement } from "./layers";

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
  const presence = usePresence(open);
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
      {presence.mounted && (
        <Portal>
          <div key={presence.opening} ref={menu} className="ui-floating ui-menu" role="menu" aria-label={label} style={style} data-state={presence.state} onKeyDown={onKeyDown}>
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
  const presence = usePresence(open);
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
      {presence.mounted && (
        <Portal>
          <div key={presence.opening} ref={panel} className="ui-floating ui-popover" role="dialog" aria-label={label} tabIndex={-1} style={style} data-state={presence.state}>
            {typeof children === "function" ? children(close) : children}
          </div>
        </Portal>
      )}
    </>
  );
}

export type TooltipProps = {
  content: ReactNode;
  children: Trigger;
  placement?: Placement;
  /** Set when the hint only repeats the control's own accessible name (an icon-only link): it is then not read out a second time. */
  decorative?: boolean;
};

const TOUCH_HOLD_MS = 400;
const TOUCH_LINGER_MS = 1800;

/**
 * A short hint. Mouse: shown on hover. Keyboard: shown on focus. Touch: shown
 * by pressing and holding, and it stays for a moment after the finger lifts
 * (a plain tap still just presses the button). Never put essential
 * information only in a tooltip.
 */
export function Tooltip({ content, children, placement = "top", decorative = false }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // True from a touch press until shortly after it ends: focus and hover events that a touch also fires are ignored.
  const touching = useRef(false);
  const id = useId();
  const style = useAnchored(anchor, tip, open, placement);
  const presence = usePresence(open);
  const later = (fn: () => void, delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(fn, delay);
  };
  const show = (delay: number) => later(() => setOpen(true), delay);
  const hide = () => {
    if (timer.current) clearTimeout(timer.current);
    setOpen(false);
  };
  useEscape(open, hide);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  // A touch tooltip also closes when the page is touched or scrolled somewhere else.
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      if (touching.current && !anchor.current?.contains(event.target as Node)) hide();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", away, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", away, true);
    };
  }, [open]);
  return (
    <>
      <span
        ref={anchor}
        className="ui-tooltip-anchor"
        onPointerEnter={(event) => event.pointerType !== "touch" && show(350)}
        onPointerLeave={(event) => event.pointerType !== "touch" && hide()}
        onPointerDown={(event) => {
          if (event.pointerType !== "touch") return hide(); // a mouse press dismisses the hint
          touching.current = true;
          show(TOUCH_HOLD_MS);
        }}
        onPointerUp={(event) => {
          if (event.pointerType !== "touch") return;
          // Held long enough: leave it up for a moment. Otherwise it was a tap: cancel.
          if (open) later(() => setOpen(false), TOUCH_LINGER_MS);
          else hide();
          // The focus and hover events a touch fires afterwards arrive within this window.
          setTimeout(() => (touching.current = false), open ? TOUCH_LINGER_MS : 600);
        }}
        onPointerCancel={() => {
          touching.current = false;
          hide();
        }}
        // Holding a finger down would otherwise open the browser's own menu over the hint.
        onContextMenu={(event) => touching.current && event.preventDefault()}
        onFocus={() => !touching.current && show(0)}
        onBlur={() => !touching.current && hide()}
      >
        {decorative ? children : cloneElement(children, { "aria-describedby": open ? id : undefined })}
      </span>
      {presence.mounted && (
        <Portal>
          <div ref={tip} id={id} role="tooltip" aria-hidden={decorative || undefined} className="ui-floating ui-tooltip" style={style} data-state={presence.state}>
            {content}
          </div>
        </Portal>
      )}
    </>
  );
}
