/** A JSON request that keeps the status and the body of a refusal, because the composer acts on the `code` in it. Never throws. */
export type JsonReply<T = any> = { ok: boolean; status: number; data: T | null; error: string | null; code: string | null };

export async function requestJson<T = any>(url: string, options: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown } = {}): Promise<JsonReply<T>> {
  try {
    const response = await fetch(url, {
      method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
      headers: options.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    });
    const data = await response.json().catch(() => null);
    const error = response.ok ? null : typeof data?.error === "string" ? data.error : `Request failed (${response.status})`;
    return { ok: response.ok, status: response.status, data, error, code: typeof data?.code === "string" ? data.code : null };
  } catch {
    return { ok: false, status: 0, data: null, error: "Could not reach the server. Check your connection and try again.", code: "offline" };
  }
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
