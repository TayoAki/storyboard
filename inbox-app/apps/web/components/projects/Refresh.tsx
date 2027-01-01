"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Draws the page again every few seconds while the worker is still busy with it, for two minutes at most. */
export function Refresh() {
  const router = useRouter();
  useEffect(() => {
    const again = setInterval(() => router.refresh(), 3000);
    const enough = setTimeout(() => clearInterval(again), 120_000);
    return () => { clearInterval(again); clearTimeout(enough); };
  }, [router]);
  return null;
}
