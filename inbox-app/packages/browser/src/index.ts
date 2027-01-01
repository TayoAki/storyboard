import { createLocalHost } from "./local";
import { createRenderHost } from "./render";
import type { BrowserHost } from "./host";

export * from "./host";
export { startGuard, type GuardOptions } from "./guard";
export { createLocalHost } from "./local";
export { createRenderHost, shellQuote } from "./render";
export { INSTALL_SCRIPT } from "./render-install";

/**
 * The browser this worker may use, from its settings:
 *   RENDER_API_KEY                 throwaway Render sandboxes (RENDER_WORKSPACE_ID when the key sees several)
 *   BROWSER_PATH                   Chrome on this computer. Ignored in production unless ALLOW_LOCAL_BROWSER=1
 * Null when neither is set: browsing is then off.
 */
export function browserHostFromEnv(isPublic: (address: string) => boolean, env: Record<string, string | undefined> = process.env): BrowserHost | null {
  if (env.RENDER_API_KEY) return createRenderHost({ apiKey: env.RENDER_API_KEY, workspaceId: env.RENDER_WORKSPACE_ID || undefined });
  if (env.BROWSER_PATH && (env.NODE_ENV !== "production" || env.ALLOW_LOCAL_BROWSER === "1")) {
    return createLocalHost({ isPublic, browserPath: env.BROWSER_PATH, upstream: env.NODE_USE_ENV_PROXY === "1" ? (env.HTTPS_PROXY ?? env.https_proxy) : undefined });
  }
  return null;
}
