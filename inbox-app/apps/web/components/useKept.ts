"use client";

import { useEffect, useState } from "react";

/** A small choice that is remembered in this browser. Starts as `initial` so the server and the browser draw the same. */
export function useKept<T extends string>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const kept = localStorage.getItem(key);
    if (kept !== null) setValue(kept as T);
  }, [key]);
  return [value, (next) => { localStorage.setItem(key, next); setValue(next); }];
}
