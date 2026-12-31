// Builds the curl examples of the documentation. Plain functions: used by server pages and tests.

export type CurlInput = { method: string; url: string; body?: unknown; idempotent?: boolean; key?: string };

const shellQuote = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** A copyable curl command. The key is read from $INBOX_API_KEY unless one is given. */
export function curlCommand({ method, url, body, idempotent, key }: CurlInput): string {
  const lines = [`curl ${method === "GET" ? "" : `-X ${method} `}${shellQuote(url)}`, `-H "Authorization: Bearer ${key ?? "$INBOX_API_KEY"}"`];
  if (idempotent) lines.push('-H "Idempotency-Key: $(uuidgen)"');
  if (body !== undefined) lines.push('-H "Content-Type: application/json"', `-d ${shellQuote(JSON.stringify(body))}`);
  return lines.join(" \\\n  ");
}

/** The site's address as the reader reached it, for examples they can paste. */
export function baseUrlFrom(headers: { get(name: string): string | null }): string {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3000";
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? (/^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https");
  // Only a plain host name and port are echoed into the page's examples.
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host) && /^https?$/.test(proto) ? `${proto}://${host}` : "https://your-inbox-app.example";
}
