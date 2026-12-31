import type { ReactNode } from "react";
import { Hero } from "./parts";

/** A gap only the owner or their lawyer can fill. Never replace one with a guess. */
export function Blank({ children }: { children: ReactNode }) {
  return <span className="site-blank">[{children}]</span>;
}

/** The frame of a legal page: the draft notice comes first, before the title. */
export function LegalDraft({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <>
      <div className="site-draft" role="note">
        <p className="site-wrap">
          <strong>Draft for a lawyer. Not in force.</strong> No lawyer has read this page. The marked gaps have to be filled in by the owner before anyone may rely on it.
        </p>
      </div>
      <Hero title={title} lead={lead} />
      <div className="site-wrap" style={{ paddingBottom: "clamp(48px, 7vw, 88px)" }}>
        <div className="site-prose">{children}</div>
      </div>
    </>
  );
}
