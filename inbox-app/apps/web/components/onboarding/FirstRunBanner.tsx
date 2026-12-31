import { firstRunState } from "./first-run";
import { FirstRunNotice } from "./FirstRunNotice";

/**
 * Mount once in app/layout.tsx, above {children}. Renders nothing unless the
 * account still needs the guided setup, and nothing on the setup screen itself.
 */
export async function FirstRunBanner() {
  const state = await firstRunState();
  if (!state.needed) return null;
  return <FirstRunNotice started={state.step !== "welcome"} />;
}
