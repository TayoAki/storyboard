import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { devPagesEnabled } from "@/lib/nav";

/** Developer screens: not found in production unless ENABLE_KIT=1, like /kit. Each page checks too, because a layout is not re-run on every move between pages. */
export default function EvalsLayout({ children }: { children: ReactNode }) {
  if (!devPagesEnabled()) notFound();
  return children;
}
