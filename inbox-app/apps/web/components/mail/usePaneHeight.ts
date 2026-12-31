"use client";

import { useEffect, useRef, useState } from "react";

const GAP = 16;

/**
 * Sizes the panes to fill the window below whatever sits above them, so the
 * page itself does not scroll on a normal screen. `pull` is a negative bottom
 * margin that takes back the page's large bottom padding.
 */
export function usePaneHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ height: number | string; pull: number }>({ height: "calc(100dvh - 290px)", pull: 0 });
  useEffect(() => {
    const measure = () => {
      const element = ref.current;
      if (!element) return;
      const top = element.getBoundingClientRect().top + window.scrollY;
      const page = element.closest(".ui-main-inner");
      const padding = page ? parseFloat(getComputedStyle(page).paddingBottom) || 0 : 0;
      const height = Math.max(380, Math.floor(window.innerHeight - top - GAP));
      const pull = -Math.max(0, padding - GAP);
      setSize((current) => (current.height === height && current.pull === pull ? current : { height, pull }));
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
  return { ref, ...size };
}
