/**
 * Microsoft Graph, reached through Composio's proxy: Composio holds the
 * person's Microsoft sign-in and adds it to each call, so this app never sees
 * it. Every address used here is on graph.microsoft.com; the proxy refuses
 * any other.
 *
 * STATUS: written from Microsoft's and Composio's published references, NOT
 * yet run against a live mailbox. The tests stub `fetch`.
 */
const PROXY = "https://backend.composio.dev/api/v3.1/tools/execute/proxy";
const GRAPH = "https://graph.microsoft.com/v1.0";

export type Method = "GET" | "POST" | "PATCH" | "DELETE";
export type Query = Record<string, string>;
export type GraphRequest = { path: string; query?: Query };

export class GraphError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "GraphError";
  }
}
/** The thing asked about is not in the mailbox (any more). */
export const isGone = (error: unknown) => error instanceof GraphError && (error.status === 404 || error.code === "ErrorInvalidIdMalformed");

/** Ids that stay the same when a message is moved. Without it, archiving would give a message a new id. */
const SAME_IDS = `IdType="ImmutableId"`;
const BUSY = new Set([429, 503, 504]);
const PER_BATCH = 20;

const search = (query: Query = {}) => {
  const text = Object.entries(query).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");
  return text && `?${text}`;
};
const failed = (status: number, data: any, what: string) =>
  new GraphError(status, String(data?.error?.code ?? ""), `Outlook ${what} failed: ${data?.error?.message ?? status}`);

export class Graph {
  constructor(private opts: { apiKey: string; userId: string; connectedAccountId: string; waitMs?: number }) {}

  async call(method: Method, path: string, options: { query?: Query; body?: unknown } = {}): Promise<any> {
    const what = `${method} ${path.replace(/\/[^/]{40,}/g, "/…")}`;
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(PROXY, {
        method: "POST",
        headers: { "x-api-key": this.opts.apiKey, "content-type": "application/json" },
        body: JSON.stringify({
          user_id: this.opts.userId, connected_account_id: this.opts.connectedAccountId, endpoint: `${GRAPH}${path}`, method,
          parameters: [
            { name: "Prefer", value: SAME_IDS, type: "header" },
            ...Object.entries(options.query ?? {}).map(([name, value]) => ({ name, value, type: "query" })),
          ],
          ...(options.body === undefined ? {} : { body: options.body }),
        }),
      });
      const json: any = await response.json().catch(() => ({}));
      if (method === "GET" && response.status === 429 && attempt < 2) { // Composio's own limit
        await new Promise((done) => setTimeout(done, (this.opts.waitMs ?? 1000) * (attempt + 1)));
        continue;
      }
      if (!response.ok) throw new Error(`Composio could not reach Outlook: ${json?.error?.message ?? response.status}`);
      const status = Number(json.status ?? 200);
      if (status < 400) return json.data ?? {};
      // Only a question is asked twice. A change may have got through.
      if (method === "GET" && BUSY.has(status) && attempt < 2) {
        await new Promise((done) => setTimeout(done, (this.opts.waitMs ?? 1000) * (attempt + 1)));
        continue;
      }
      throw failed(status, json.data, what);
    }
  }

  get(path: string, query?: Query): Promise<any> {
    return this.call("GET", path, { query });
  }

  /** Several questions in one call. The answers keep the order; one that failed is a GraphError in its place. */
  async all(requests: GraphRequest[]): Promise<any[]> {
    const answers: any[] = [];
    for (let start = 0; start < requests.length; start += PER_BATCH) {
      const part = requests.slice(start, start + PER_BATCH);
      const data = await this.call("POST", "/$batch", {
        body: { requests: part.map((request, index) => ({ id: String(index), method: "GET", url: `${request.path}${search(request.query)}`, headers: { Prefer: SAME_IDS } })) },
      });
      const byId = new Map<string, any>((Array.isArray(data.responses) ? data.responses : []).map((entry: any) => [String(entry.id), entry]));
      for (const [index, request] of part.entries()) {
        const entry = byId.get(String(index));
        // Outlook lets only a few through at once: what it turned away is asked again on its own.
        if (!entry || BUSY.has(Number(entry.status))) answers.push(await this.get(request.path, request.query).catch((error) => error));
        else answers.push(Number(entry.status) < 400 ? (entry.body ?? {}) : failed(Number(entry.status), entry.body, `GET ${request.path}`));
      }
    }
    return answers;
  }

  /** Every item of a list, following its pages. */
  async list(first: GraphRequest, pages = 10): Promise<any[]> {
    return this.rest(await this.get(first.path, first.query), pages - 1);
  }
  /** What a page already read holds, and what follows it. */
  async rest(page: any, pages = 9): Promise<any[]> {
    const items: any[] = [...(page?.value ?? [])];
    for (let next = nextPage(page); next && pages > 0; pages--) {
      const data = await this.get(next.path, next.query);
      items.push(...(data.value ?? []));
      next = nextPage(data);
    }
    return items;
  }
}

/** Where a list goes on, or null. Only an address of the mailbox's own messages is ever followed. */
export function nextPage(page: any): GraphRequest | null {
  return pageAddress(page?.["@odata.nextLink"]);
}
export function pageAddress(link: unknown): GraphRequest | null {
  if (typeof link !== "string" || !link.startsWith(`${GRAPH}/me/`)) return null;
  const url = new URL(link);
  const path = url.pathname.slice("/v1.0".length);
  if (!/^\/me\/(mailFolders(\/|\(')[^/]+\/)?messages$/i.test(path)) return null;
  return { path, query: Object.fromEntries(url.searchParams) };
}

/** A value inside a Graph filter. */
export const odata = (value: string) => `'${value.replace(/'/g, "''")}'`;
export const messagePath = (id: string) => `/me/messages/${encodeURIComponent(id)}`;
