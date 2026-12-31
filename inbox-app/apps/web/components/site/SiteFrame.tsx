import type { ReactNode } from "react";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/**
 * A longer page is sent after its loading skeleton (app/loading.tsx wraps every
 * route) in a hidden block at the end of <body>, and a script moves it into
 * place. Without scripts this shows the block between header and footer instead.
 */
const WITHOUT_SCRIPT = `body{display:flex;flex-direction:column}.site{display:contents}.site-main:has(>[aria-label="Loading"]){display:none}body>div[hidden][id^="S:"]{display:block!important;order:1;flex:1}.site-foot{order:2}`;

/**
 * The frame of the public site. The root layout draws it, outside that
 * skeleton, so the header is there at once. Its styles come with
 * app/(site)/layout.tsx.
 */
export function SiteFrame({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  return (
    <div className="site">
      <noscript>
        <style dangerouslySetInnerHTML={{ __html: WITHOUT_SCRIPT }} />
      </noscript>
      <a className="ui-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader signedIn={signedIn} />
      <main id="main" className="site-main" tabIndex={-1}>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
