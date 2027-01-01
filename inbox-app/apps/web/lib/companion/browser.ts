/** Whether the worker can give the AI a browser. The same rule as browserHostFromEnv in packages/browser, which the web app may not import. */
export function browserAvailable(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.RENDER_API_KEY) || Boolean(env.BROWSER_PATH && (env.NODE_ENV !== "production" || env.ALLOW_LOCAL_BROWSER === "1"));
}
