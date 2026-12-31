/** The fixed list of hosts this package may talk to. Every request goes through `callJson`. */
const HOSTS = new Set(["www.googleapis.com", "oauth2.googleapis.com", "graph.microsoft.com", "login.microsoftonline.com"]);
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 8_000_000;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The address if it is https on a listed host, without credentials or a port. Throws otherwise. */
export function allowedUrl(address: string): URL {
  const url = new URL(address);
  if (url.protocol !== "https:" || !HOSTS.has(url.hostname) || url.port || url.username || url.password) throw new Error("That address is not one this app may call.");
  return url;
}

export type Answer = { status: number; json: any };
/** One request. Redirects are not followed, and an error never carries the key or the address. */
export async function callJson(fetcher: Fetch, address: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  const url = allowedUrl(address);
  let response: Response;
  try {
    response = await fetcher(url.toString(), { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Error(`${url.hostname} could not be reached.`);
  }
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new Error(`${url.hostname} sent more than expected.`);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the status says enough.
  }
  return { status: response.status, json };
}
