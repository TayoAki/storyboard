"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

type Guard = {
  /** True while leaving would lose text. */
  active: boolean;
  /** Called when the person follows a link inside the app. Resolve true to let them go. */
  onLeave: () => Promise<boolean>;
};

/**
 * Warns before text is lost. Closing the tab, reloading, or typing another
 * address shows the browser's own "leave site?" question. A link inside the
 * app is held back until `onLeave` agrees (it saves first, and asks only if
 * saving is not possible). The browser's Back button is not covered: the
 * framework offers no way to hold it back.
 */
export function useLeaveGuard({ active, onLeave }: Guard) {
  const router = useRouter();
  const latest = useRef({ active, onLeave });
  latest.current = { active, onLeave };

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!latest.current.active) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      if (!latest.current.active || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return; // another site: the browser's own question covers it
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      void latest.current.onLeave().then((go) => {
        if (go) router.push(`${url.pathname}${url.search}${url.hash}`);
      });
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [router]);
}
