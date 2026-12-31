import type { ReactNode } from "react";
import { currentSession } from "@/lib/account";
import styles from "./booking.module.css";

/** The guests' pages, a little wider than the sign-in column. A host looking at their own page sees it inside the app. */
export async function GuestFrame({ title, intro, eyebrow, children }: { title: string; intro?: string; eyebrow?: string; children: ReactNode }) {
  const session = await currentSession().catch(() => null);
  return (
    <div className={session ? styles.plain : styles.wide}>
      <header style={{ marginBottom: "var(--s-5)", overflowWrap: "anywhere" }}>
        {eyebrow && <div className="ui-muted">{eyebrow}</div>}
        <h1 style={{ margin: 0 }}>{title}</h1>
        {intro && <p className="ui-muted" style={{ margin: "var(--s-2) 0 0", whiteSpace: "pre-line" }}>{intro}</p>}
      </header>
      {children}
    </div>
  );
}
