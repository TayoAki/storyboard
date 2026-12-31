"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { placeFloating, type Placement } from "./place";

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

export const EXIT_MS = 140;

/**
 * Keeps something mounted for a moment after `open` turns false, so CSS can
 * play an exit animation: render while `mounted`, put `data-state={state}`
 * ("open" | "closing") on the element, and key it with `opening`. With reduced
 * motion it unmounts at once.
 */
export function usePresence(open: boolean, exitMs = EXIT_MS): { mounted: boolean; state: "open" | "closing"; opening: number } {
  const [lingering, setLingering] = useState(false);
  // Counts openings. Used as a React key, so reopening during the exit animation still starts with fresh content.
  const opening = useRef(0);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) opening.current += 1;
  wasOpen.current = open;
  useEffect(() => {
    if (open) {
      setLingering(true);
      return;
    }
    if (!lingering) return;
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      setLingering(false);
      return;
    }
    const timer = setTimeout(() => setLingering(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, lingering, exitMs]);
  return { mounted: open || lingering, state: open ? "open" : "closing", opening: opening.current };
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

export { placeFloating, type Placement } from "./place";

/**
 * Positions a floating element next to its anchor using fixed coordinates.
 * Flips to the other side when there is no room and stays inside the viewport.
 * Pass `matchWidth` to make the floating element as wide as its anchor (listboxes).
 */
export function useAnchored(anchor: RefObject<HTMLElement | null>, floating: RefObject<HTMLElement | null>, open: boolean, placement: Placement = "bottom-start", gap = 6): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ position: "fixed", top: 0, left: 0, opacity: 0, pointerEvents: "none" });
  useIsoLayoutEffect(() => {
    if (!open) return;
    // The first overlay on a page: its Portal mounts just after this runs, so look again for a few frames.
    let frame = 0;
    let tries = 0;
    const update = () => {
      const a = anchor.current?.getBoundingClientRect();
      const f = floating.current?.getBoundingClientRect();
      if (!a || !f) {
        cancelAnimationFrame(frame);
        if (tries++ < 10) frame = requestAnimationFrame(update);
        return;
      }
      setStyle({ position: "fixed", ...placeFloating(a, f, { width: window.innerWidth, height: window.innerHeight }, placement, gap) });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, placement, gap, anchor, floating]);
  // Closed: keep the last position (so an exit animation plays in place) but let presses through.
  return open ? style : { ...style, pointerEvents: "none" };
}
