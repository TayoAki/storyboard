"use client";

import type { AnnouncementTone } from "@app/db";
import { useState } from "react";
import { Banner } from "@/components/ui";
import { parseSeen, SEEN_COOKIE } from "./seen";
import { LINES } from "./text";

/** One announcement, as plain text. Closing it is remembered in this browser. */
export function AnnouncementBanner({ id, title, body, tone }: { id: string; title: string; body: string; tone: AnnouncementTone }) {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  return (
    <Banner
      tone={tone} title={title}
      onDismiss={() => {
        // Read now, not when the page was made: another one may have been closed since.
        const seen = parseSeen(document.cookie.split("; ").find((part) => part.startsWith(`${SEEN_COOKIE}=`))?.slice(SEEN_COOKIE.length + 1));
        document.cookie = `${SEEN_COOKIE}=${[...seen, id].slice(-20).join(".")}; path=/; max-age=31536000; samesite=lax`;
        setClosed(true);
      }}
    >
      <span style={LINES}>{body}</span>
    </Banner>
  );
}
