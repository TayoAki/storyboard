import type { ReactNode } from "react";
import { Icon } from "@/components/ui";

/** The frame for someone who is not signed in: the brand and one centred column, without the app's navigation. */
export function SignedOutFrame({ children }: { children: ReactNode }) {
  return (
    <main id="main" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "var(--s-5) var(--s-4)" }}>
      <div style={{ width: "100%", maxWidth: 420, display: "grid", gap: "var(--s-5)" }}>
        <div className="ui-brand" style={{ justifySelf: "center" }}>
          <span className="ui-brand-mark" aria-hidden="true">
            <Icon name="mail" size={16} />
          </span>
          <span className="ui-brand-name">Inbox app</span>
        </div>
        {children}
      </div>
    </main>
  );
}
