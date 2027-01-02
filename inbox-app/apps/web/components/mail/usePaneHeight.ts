"use client";

import { useEffect, useRef, useState } from "react";

/** Sizes the panes to fill the window below whatever sits above them, so the page itself does not scroll. */
export function usePaneHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | string>("calc(100dvh - 92px - var(--tabs-h))");
  useEffect(() => {
    const measure = () => {
      const element = ref.current;
      if (!element) return;
      const top = element.getBoundingClientRect().top + window.scrollY;
      const tabs = document.querySelector<HTMLElement>(".ui-phone-tabs")?.offsetHeight ?? 0; // 0 where it is hidden
      setHeight(Math.max(380, Math.floor(window.innerHeight - top - tabs)));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    if (ref.current?.parentElement) observer.observe(ref.current.parentElement);
    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, []);
  return { ref, height };
}
