"use client";

import { useEffect, useRef, useState } from "react";

/** Sizes the panes to fill the window below whatever sits above them, so the page itself does not scroll. */
export function usePaneHeight() {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | string>("calc(100dvh - 92px)");
  useEffect(() => {
    const measure = () => {
      const element = ref.current;
      if (!element) return;
      const top = element.getBoundingClientRect().top + window.scrollY;
      setHeight(Math.max(380, Math.floor(window.innerHeight - top)));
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
