"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/** Internal plumbing shared by Dialog, Drawer, DropdownMenu, Popover and Tooltip. */

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

// False during server rendering and hydration, true afterwards, so a portal opened later mounts at once.
let hydrated = false;

/** Renders children at the end of <body>, so nothing can clip them. */
export function Portal({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(hydrated);
  useEffect(() => {
    hydrated = true;
    setMounted(true);
  }, []);
  return mounted ? createPortal(children, document.body) : null;
}

// Open layers, oldest first. Escape only closes the newest one.
const stack: symbol[] = [];

/** Calls onEscape when Escape is pressed and this is the topmost open layer. */
export function useEscape(active: boolean, onEscape: () => void) {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const id = Symbol("layer");
    stack.push(id);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || stack[stack.length - 1] !== id) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(id), 1);
    };
  }, [active]);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => element.offsetParent !== null || element === document.activeElement);
}

/**
 * While active: moves focus into the container (to [data-autofocus], else the
 * first focusable element, else the container), keeps Tab inside it, and puts
 * focus back where it was when it ends.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const container = ref.current;
    if (!active || !container) return;
    const previous = document.activeElement as HTMLElement | null;
    const first = container.querySelector<HTMLElement>("[data-autofocus]") ?? focusableIn(container)[0] ?? container;
    first.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = focusableIn(container);
      if (items.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const start = items[0]!;
      const end = items[items.length - 1]!;
      const current = document.activeElement;
      if (event.shiftKey && (current === start || current === container)) {
        event.preventDefault();
        end.focus();
      } else if (!event.shiftKey && current === end) {
        event.preventDefault();
        start.focus();
      }
    };
    // If focus escapes to the page behind (for example by clicking), pull it back.
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (!container.contains(target) && !target.closest?.(".ui-floating, .ui-overlay, .ui-toasts")) (focusableIn(container)[0] ?? container).focus();
    };
    container.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      container.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [ref, active]);
}

let locks = 0;
/** Stops the page behind an overlay from scrolling. */
export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    locks += 1;
    document.documentElement.classList.add("ui-scroll-locked");
    return () => {
      locks -= 1;
      if (locks === 0) document.documentElement.classList.remove("ui-scroll-locked");
    };
  }, [active]);
}

/** Calls onOutside for a pointer press outside all the given elements. */
export function useOutsidePress(active: boolean, refs: RefObject<HTMLElement | null>[], onOutside: () => void) {
  const latest = useRef({ refs, onOutside });
  latest.current = { refs, onOutside };
  useEffect(() => {
    if (!active) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (latest.current.refs.some((ref) => ref.current?.contains(target))) return;
      latest.current.onOutside();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [active]);
}

export type Placement = "bottom-start" | "bottom-end" | "bottom" | "top-start" | "top-end" | "top";

/**
 * Positions a floating element next to its anchor using fixed coordinates.
 * Flips above/below when there is no room and stays inside the viewport.
 */
export function useAnchored(anchor: RefObject<HTMLElement | null>, floating: RefObject<HTMLElement | null>, open: boolean, placement: Placement = "bottom-start", gap = 6): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ position: "fixed", top: 0, left: 0, opacity: 0, pointerEvents: "none" });
  useIsoLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const a = anchor.current?.getBoundingClientRect();
      const f = floating.current?.getBoundingClientRect();
      if (!a || !f) return;
      const margin = 8;
      const [side, align = "center"] = placement.split("-");
      const roomBelow = window.innerHeight - a.bottom - gap - margin;
      const roomAbove = a.top - gap - margin;
      const below = side === "bottom" ? f.height <= roomBelow || roomBelow >= roomAbove : !(f.height <= roomAbove || roomAbove >= roomBelow);
      let top = below ? a.bottom + gap : a.top - gap - f.height;
      let left = align === "start" ? a.left : align === "end" ? a.right - f.width : a.left + a.width / 2 - f.width / 2;
      left = Math.max(margin, Math.min(left, window.innerWidth - f.width - margin));
      top = Math.max(margin, Math.min(top, window.innerHeight - f.height - margin));
      setStyle({ position: "fixed", top: Math.round(top), left: Math.round(left) });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, placement, gap, anchor, floating]);
  return open ? style : { position: "fixed", top: 0, left: 0, opacity: 0, pointerEvents: "none" };
}
