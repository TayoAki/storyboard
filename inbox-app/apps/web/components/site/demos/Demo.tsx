import type { ReactNode } from "react";

/** The frame around every working example: an envelope edge, and a line saying what is real about it. */
export function Demo({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="site-demo" aria-label={label}>
      <p className="site-demo-note">
        <strong>Try it.</strong> {note ?? "The people and emails are invented. Nothing is sent or saved."}
      </p>
      <div className="site-demo-body">{children}</div>
    </section>
  );
}
