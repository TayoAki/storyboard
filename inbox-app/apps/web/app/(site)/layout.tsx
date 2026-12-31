import type { Metadata } from "next";
import type { ReactNode } from "react";
import { siteOrigin } from "@/lib/site/config";
import "@/components/site/site.css";

const ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect width="28" height="28" rx="8" fill="#1f6f54"/><path d="M7 9h14v10H7zM7 10l7 5 7-5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>')}`;

export function generateMetadata(): Metadata {
  const origin = siteOrigin();
  return {
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    icons: { icon: ICON },
    // Each page says for itself whether it may be indexed (pageMeta). This is the answer for one that forgets.
    robots: { index: false, follow: false },
  };
}

/** What every public page shares: its styles and metadata. The header and footer are drawn by the root layout (components/site/SiteFrame.tsx). */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return children;
}
