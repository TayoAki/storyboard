import { createHash } from "node:crypto";
import { summarizeThread } from "./composio-threads";
import { isEmptyFilter, messageMeets } from "./filter";
import { GraphError, odata, pageAddress, type Graph, type GraphRequest, type Query } from "./outlook-graph";
import { fileParts, folderOf, isStarred, LIGHT_QUERY, sizeOf, SUMMARY_QUERY, toFilterable, toOutlookMessage, type Folders } from "./outlook-parse";
import { outOfTrash, pageLimit, type ListThreadsInput, type ReadThreadOptions, type ThreadPage, type ThreadSummary, type ThreadView } from "./provider";

/**
 * Conversations in Outlook. Graph lists messages, not conversations, so the
 * newest messages are read a page at a time, and each conversation met for the
 * first time is fetched whole. Nothing is remembered between pages: a
 * conversation belongs to the page where its newest matching message is, which
 * every page can work out for itself.
 */
type Context = { graph: Graph; owner: string; folders: Folders };

const PAGE = 50;
/** How many pages of messages one answer may read. Past that it returns what it has, and where to go on. */
const SCAN_PAGES = 8;
const SEARCH_PAGES = 4;

/** Where the messages of a view are. The others are picked out of all mail. */
const VIEW_PATH: Partial<Record<ThreadView, string>> = { inbox: "/me/mailFolders/inbox/messages", sent: "/me/mailFolders/sentitems/messages", trash: "/me/mailFolders/deleteditems/messages", drafts: "/me/mailFolders/drafts/messages" };

const conversationOf = (data: any) => String(data.conversationId ?? data.id);
const short = (id: string) => createHash("sha256").update(id).digest("base64url").slice(0, 8);
/** Graph's order: by when it came in, whatever `timeOf` says about a draft. */
const placeOf = (data: any) => Date.parse(String(data.receivedDateTime ?? "")) || 0;

type Cursor = { at?: number; ids?: string[]; next?: string; seen?: string[] };
const encode = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor)).toString("base64url");
/** A cursor comes back from a browser: anything that is not one of ours starts at the top. */
function decode(text: string | undefined): Cursor {
  try {
    const value = JSON.parse(Buffer.from(text ?? "", "base64url").toString("utf8"));
    const strings = (list: unknown) => (Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === "string") : []);
    if (typeof value?.next === "string" && pageAddress(value.next)) return { next: value.next, seen: strings(value.seen) };
    if (Number.isSafeInteger(value?.at) && value.at > 0 && value.at < 8.64e15) return { at: value.at, ids: strings(value.ids) };
  } catch {
    // Falls through.
  }
  return {};
}

/** Does this one message put its conversation in the view? */
function inView(data: any, view: ThreadView, { folders, owner }: Context): boolean {
  const folder = folderOf(data, folders);
  if (view === "trash") return folder === "deleteditems" && data.isDraft !== true;
  if (folder === "deleteditems" || (folder === "junkemail" && view !== "starred")) return false;
  switch (view) {
    case "inbox": return folder === "inbox";
    case "sent": return folder === "sentitems";
    case "drafts": return data.isDraft === true;
    case "starred": return isStarred(data);
    case "archived": return folder !== "inbox" && data.isDraft !== true && toFilterable(data, owner, folders).inbound;
    case "all": return true;
  }
}

/** The messages a list is made of: in the view, with the label, and meeting the filter. */
const wanted = (context: Context, input: ListThreadsInput) => (data: any) =>
  inView(data, input.view, context) && (!input.label || (data.categories ?? []).includes(input.label)) && messageMeets(toFilterable(data, context.owner, context.folders), input.filter ?? {});

/** What Graph may sort out itself. The date comes first because the list is ordered by it. */
function serverFilter(input: ListThreadsInput, before: number | undefined): { dates: string; all: string } {
  const filter = input.filter ?? {};
  const until = Math.min(...[before, filter.before?.getTime()].filter((time): time is number => time !== undefined));
  const dates = [`receivedDateTime ge ${(filter.after ?? new Date(0)).toISOString()}`];
  if (Number.isFinite(until)) dates.push(`receivedDateTime le ${new Date(until).toISOString()}`);
  const more: string[] = [];
  for (const label of new Set([input.label, filter.label])) if (label) more.push(`categories/any(c:c eq ${odata(label)})`);
  if (filter.unread) more.push("isRead eq false");
  if (filter.hasAttachment) more.push("hasAttachments eq true");
  if (filter.starred || input.view === "starred") more.push("flag/flagStatus eq 'flagged'");
  return { dates: dates.join(" and "), all: [...dates, ...more].join(" and ") };
}

const conversation = (id: string, query: Query): GraphRequest => ({ path: "/me/messages", query: { $filter: `conversationId eq ${odata(id)}`, $top: String(PAGE), ...query } });

/** Every message of a conversation, oldest first: what was not thrown away, or what was. */
export async function readConversation(graph: Graph, folders: Folders, id: string, query: Query, options?: ReadThreadOptions): Promise<any[]> {
  const request = conversation(id, query);
  return outOfTrash(inOrder(await graph.list(request)), (item) => folderOf(item, folders) === "deleteditems", options).filter((item) => item.isDraft !== true || folderOf(item, folders) !== "deleteditems");
}
const inOrder = (items: any[]) => items.sort((a, b) => placeOf(a) - placeOf(b));

async function readConversations({ graph, folders }: Context, ids: string[], view: ThreadView): Promise<Map<string, any[]>> {
  const pages = await graph.all(ids.map((id) => conversation(id, SUMMARY_QUERY)));
  const found = new Map<string, any[]>();
  for (const [index, id] of ids.entries()) {
    let page = pages[index];
    // Should Outlook refuse the details (files and size), the list does without them.
    if (page instanceof GraphError && page.status === 400) page = await graph.get("/me/messages", conversation(id, LIGHT_QUERY).query);
    if (page instanceof Error) throw page;
    found.set(id, inOrder((await graph.rest(page)).filter((item) => (folderOf(item, folders) === "deleteditems") === (view === "trash"))));
  }
  return found;
}

function summary({ owner, folders }: Context, threadId: string, items: any[]): ThreadSummary {
  const sizes = items.map(sizeOf);
  const files = items.map((item) => fileParts(item)?.length ?? (item.hasAttachments === true ? null : 0));
  return {
    ...summarizeThread(owner, threadId, items.map((item) => toOutlookMessage(item, owner, folders)), new Set(items.filter((item) => item.isDraft).map((item) => String(item.id))), ""),
    ...(sizes.every((size) => size !== null) ? { size: sizes.reduce<number>((sum, size) => sum + size!, 0) } : {}),
    ...(files.every((count) => count !== null) ? { files: files.reduce<number>((sum, count) => sum + count!, 0) } : {}),
  };
}

/** Does the conversation as a whole belong in the list? */
function belongs(context: Context, input: ListThreadsInput, items: any[]): boolean {
  if (items.length === 0 || (input.view === "archived" && items.some((item) => folderOf(item, context.folders) === "inbox"))) return false;
  const left = (input.exclude ?? []).filter((filter) => !isEmptyFilter(filter));
  return left.length === 0 || !items.some((item) => { const message = toFilterable(item, context.owner, context.folders); return left.some((filter) => messageMeets(message, filter)); });
}

/** Ask again in a simpler way when Outlook did not accept the question itself. Any other failure stays one. */
function orSimpler<T>(error: unknown, again: () => Promise<T>): Promise<T> {
  if (error instanceof GraphError && error.status === 400) return again();
  throw error;
}
const newestFirst = (threads: ThreadSummary[]) => threads.sort((a, b) => b.latestAt.getTime() - a.latestAt.getTime());

export function listOutlookThreads(context: Context, input: ListThreadsInput): Promise<ThreadPage> {
  return input.query?.trim() ? searchThreads(context, input, input.query.trim()) : pageThreads(context, input);
}

async function pageThreads(context: Context, input: ListThreadsInput): Promise<ThreadPage> {
  const { graph, folders } = context;
  const limit = pageLimit(input.limit);
  const cursor = decode(input.cursor);
  const before = new Set(cursor.ids ?? []);
  const shown = (data: any) => cursor.at !== undefined && (placeOf(data) > cursor.at || (placeOf(data) === cursor.at && before.has(short(String(data.id)))));
  const match = wanted(context, input);
  const threads: ThreadSummary[] = [];
  const met = new Set<string>();
  let last: { at: number; ids: string[] } | null = cursor.at === undefined ? null : { at: cursor.at, ids: cursor.ids ?? [] };
  const pass = (data: any) => {
    const at = placeOf(data);
    last = last?.at === at ? { at, ids: [...last.ids, short(String(data.id))] } : { at, ids: [short(String(data.id))] };
  };

  const path = VIEW_PATH[input.view] ?? "/me/messages";
  const ask = (details: Query, filter: string) => graph.get(path, { ...details, $filter: filter, $orderby: "receivedDateTime desc", $top: String(PAGE) });
  const filter = serverFilter(input, cursor.at);
  // Outlook calls some mixtures too complex. By date alone works; the rest is then sorted out here.
  let page = await ask(SUMMARY_QUERY, filter.all).catch((error) => orSimpler(error, () => ask(LIGHT_QUERY, filter.dates)));

  for (let read = 1; ; read++) {
    const fresh = ((page.value ?? []) as any[]).filter((data) => !shown(data));
    const next = pageAddress(page["@odata.nextLink"]);
    for (let start = 0; start < fresh.length; ) {
      // Fetch as many conversations at once as could still fit on the page.
      const ids: string[] = [];
      let end = start;
      for (; end < fresh.length; end++) {
        const id = conversationOf(fresh[end]);
        if (!match(fresh[end]) || met.has(id) || ids.includes(id)) continue;
        if (ids.length === limit - threads.length) break;
        ids.push(id);
      }
      const whole = ids.length ? await readConversations(context, ids, input.view) : new Map<string, any[]>();
      for (; start < end; start++) {
        pass(fresh[start]);
        const items = whole.get(conversationOf(fresh[start]));
        if (!items || met.has(conversationOf(fresh[start])) || !match(fresh[start])) continue;
        met.add(conversationOf(fresh[start]));
        // Its newest match was further up: an earlier page has it.
        if (items.some((item) => match(item) && shown(item)) || !belongs(context, input, items)) continue;
        threads.push(summary(context, conversationOf(fresh[start]), items));
      }
      if (threads.length === limit) return { threads: newestFirst(threads), nextCursor: start < fresh.length || next ? encode(last!) : null };
    }
    if (!next) return { threads: newestFirst(threads), nextCursor: null };
    if (read >= SCAN_PAGES) return { threads: newestFirst(threads), nextCursor: last ? encode(last) : null };
    page = await graph.get(next.path, next.query);
  }
}

/** Words typed in the search box. Outlook's own search words (from:, subject:, hasattachment:) work too. It cannot be mixed with a filter, so the rest is sorted out here. */
async function searchThreads(context: Context, input: ListThreadsInput, words: string): Promise<ThreadPage> {
  const { graph } = context;
  const cursor = decode(input.cursor);
  const seen = new Set(cursor.seen ?? []);
  const match = wanted(context, input);
  const threads: ThreadSummary[] = [];
  let request: GraphRequest = cursor.next
    ? pageAddress(cursor.next)!
    : { path: VIEW_PATH[input.view] ?? "/me/messages", query: { ...SUMMARY_QUERY, $search: `"${words.replace(/["\\\r\n]/g, " ").trim()}"`, $top: String(pageLimit(input.limit)) } };
  for (let read = 1; ; read++) {
    const page = await graph.get(request.path, request.query);
    const ids: string[] = [...new Set<string>(((page.value ?? []) as any[]).filter(match).map(conversationOf))].filter((id) => !seen.has(short(id)));
    for (const id of ids) seen.add(short(id));
    for (const [id, items] of ids.length ? await readConversations(context, ids, input.view) : []) if (belongs(context, input, items)) threads.push(summary(context, id, items));
    const link = page["@odata.nextLink"];
    const next = pageAddress(link);
    if (!next || threads.length > 0 || read >= SEARCH_PAGES) return { threads: newestFirst(threads), nextCursor: next ? encode({ next: link, seen: [...seen].slice(-200) }) : null };
    request = next;
  }
}
