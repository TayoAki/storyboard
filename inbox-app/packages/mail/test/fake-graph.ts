/**
 * A stand-in for Composio's proxy with an Outlook mailbox behind it, answering
 * as Microsoft's Graph reference says. It shows that the adapter's logic is
 * right, not that Microsoft's real answers look like this.
 */
export type Mail = Record<string, any>;
type Asked = { method: string; path: string; query: Record<string, string>; body: any; headers: Record<string, string> };
const GRAPH = "https://graph.microsoft.com/v1.0";
const WELL_KNOWN = ["inbox", "sentitems", "drafts", "deleteditems", "junkemail", "archive"];
const person = (email: string, name?: string) => ({ emailAddress: { address: email, name: name ?? email } });

export class FakeGraph {
  mail: Mail[] = [];
  asked: Asked[] = [];
  uploads: { url: string; range: string; size: number; auth: string | null }[] = [];
  categories: string[] = ["Red category"];
  /** Answers given instead of the real one: return {status, data} to take over. */
  intercept: (asked: Asked) => { status: number; data?: any } | null = () => null;
  private made = 0;
  constructor(readonly owner: string) {}

  add(id: string, extra: Mail = {}): Mail {
    const { from = "dana@acme.test", to = [this.owner], folder = "inbox", at = "2026-05-01T09:00:00Z", files = [], headers, size = 1000, ...rest } = extra;
    const message: Mail = {
      id, conversationId: `conv-${id}`, subject: `Subject ${id}`, from: person(from, rest.fromName), toRecipients: to.map((email: string) => person(email)), ccRecipients: [],
      receivedDateTime: at, lastModifiedDateTime: at, isRead: false, isDraft: folder === "drafts", flag: { flagStatus: "notFlagged" }, categories: [], parentFolderId: `folder-${folder}`,
      bodyPreview: `Body of ${id}`, body: { contentType: "html", content: `<html><body><p>Body of ${id}</p></body></html>` }, internetMessageHeaders: headers,
      attachments: files.map((file: any, index: number) => ({ "@odata.type": "#microsoft.graph.fileAttachment", id: `att-${id}-${index}`, isInline: false, contentType: "text/plain", size: Buffer.from(file.content ?? "", "utf8").length + 180, contentBytes: Buffer.from(file.content ?? "").toString("base64"), ...file })),
      singleValueExtendedProperties: [{ id: "Integer 0x0E08", value: String(size) }], ...rest,
    };
    message.hasAttachments = message.attachments.length > 0;
    this.mail.push(message);
    return message;
  }
  find(id: string) { return this.mail.find((message) => message.id === id); }

  private list(path: string, query: Record<string, string>) {
    const folder = /^\/me\/mailFolders\/([^/]+)\/messages$/.exec(path)?.[1];
    let items = this.mail.filter((message) => !folder || message.parentFolderId === `folder-${folder}`);
    const filter = query.$filter ?? "";
    if (query.$search && (filter || query.$orderby)) return { status: 400, data: { error: { code: "SearchWithFilter", message: "not together" } } };
    if (query.$orderby?.startsWith("receivedDateTime") && filter && !filter.startsWith("receivedDateTime")) return { status: 400, data: { error: { code: "InefficientFilter", message: "The restriction or sort order is too complex" } } };
    for (const term of filter.split(/ and (?=[a-zA-Z/]+(?: |\())/).filter(Boolean)) {
      const time = /^(receivedDateTime|lastModifiedDateTime) (ge|le) (\S+)$/.exec(term);
      const category = /^categories\/any\(c:c eq '(.*)'\)$/.exec(term);
      const conversation = /^conversationId eq '(.*)'$/.exec(term);
      if (time) items = items.filter((m) => (time[2] === "ge" ? Date.parse(m[time[1]!]) >= Date.parse(time[3]!) : Date.parse(m[time[1]!]) <= Date.parse(time[3]!)));
      else if (category) items = items.filter((m) => m.categories.includes(category[1]!.replace(/''/g, "'")));
      else if (conversation) items = items.filter((m) => m.conversationId === conversation[1]!.replace(/''/g, "'"));
      else if (term === "isRead eq false") items = items.filter((m) => !m.isRead);
      else if (term === "hasAttachments eq true") items = items.filter((m) => m.hasAttachments);
      else if (term === "flag/flagStatus eq 'flagged'") items = items.filter((m) => m.flag.flagStatus === "flagged");
      else return { status: 400, data: { error: { code: "BadRequest", message: `cannot read: ${term}` } } };
    }
    if (query.$search) { const word = query.$search.replace(/"/g, "").toLowerCase(); items = items.filter((m) => JSON.stringify([m.subject, m.body.content, m.from]).toLowerCase().includes(word)); }
    const field = query.$orderby?.split(" ")[0] ?? "receivedDateTime";
    const way = query.$orderby?.endsWith("asc") ? 1 : -1;
    items = [...items].sort((a, b) => way * (Date.parse(a[field]) - Date.parse(b[field])));
    const skip = Number(query.$skip ?? 0), top = Number(query.$top ?? 10);
    const more = skip + top < items.length;
    return { status: 200, data: { value: items.slice(skip, skip + top), ...(more ? { "@odata.nextLink": `${GRAPH}${path}?${new URLSearchParams({ ...query, $skip: String(skip + top) })}` } : {}) } };
  }

  private answer(asked: Asked): { status: number; data?: any } {
    const taken = this.intercept(asked);
    if (taken) return taken;
    const { method, path, query, body } = asked;
    if (path === "/$batch") {
      return { status: 200, data: { responses: body.requests.map((request: any) => {
        const url = new URL(`${GRAPH}${request.url}`);
        const answer = this.ask({ method: request.method, path: url.pathname.slice(5), query: Object.fromEntries(url.searchParams), body: undefined, headers: request.headers });
        return { id: request.id, status: answer.status, body: answer.data };
      }).reverse() } }; // Graph may answer in any order
    }
    const folder = /^\/me\/mailFolders\/([^/]+)$/.exec(path)?.[1];
    if (folder) return WELL_KNOWN.includes(folder) ? { status: 200, data: { id: `folder-${folder}` } } : missing;
    if (path === "/me") return { status: 200, data: { displayName: "Me Myself", mail: this.owner } };
    if (path === "/me/outlook/masterCategories") {
      if (method === "POST") this.categories.push(body.displayName);
      return { status: method === "POST" ? 201 : 200, data: { value: this.categories.map((displayName) => ({ displayName })) } };
    }
    if (/^\/me\/(mailFolders\/[^/]+\/)?messages$/.test(path)) {
      if (method === "GET") return this.list(path, query);
      return { status: 201, data: this.draft(body, {}) };
    }
    const [, encoded, rest] = /^\/me\/messages\/([^/]+)(\/.*)?$/.exec(path) ?? [];
    const message = encoded ? this.find(decodeURIComponent(encoded)) : undefined;
    if (!message) return missing;
    if (!rest) {
      if (method === "GET") return { status: 200, data: message };
      if (method === "DELETE") { this.mail = this.mail.filter((m) => m !== message); return { status: 204 }; }
      if (!message.isDraft && (body.subject !== undefined || body.body)) return { status: 400, data: { error: { code: "ErrorInvalidPropertySet", message: "not a draft" } } };
      Object.assign(message, body);
      return { status: 200, data: message };
    }
    if (rest === "/move") { message.parentFolderId = WELL_KNOWN.includes(body.destinationId) ? `folder-${body.destinationId}` : body.destinationId; return { status: 201, data: message }; }
    if (rest === "/send") { message.isDraft = false; message.parentFolderId = "folder-sentitems"; return { status: 202 }; }
    if (rest === "/createReply") return { status: 201, data: this.draft(body.message, { conversationId: message.conversationId, subject: `RE: ${message.subject}` }) };
    if (rest === "/createForward") return { status: 201, data: this.draft(body, { subject: `FW: ${message.subject}`, body: message.body, attachments: message.attachments }) };
    if (rest === "/attachments" && method === "POST") { message.attachments.push({ id: `att-new-${++this.made}`, isInline: false, size: Buffer.from(body.contentBytes, "base64").length + 180, ...body }); return { status: 201, data: {} }; }
    if (rest === "/attachments/createUploadSession") { this.pending = { message, item: body.AttachmentItem }; return { status: 201, data: { uploadUrl: "https://outlook.office.com/upload/1?authtoken=x" } }; }
    const file = message.attachments.find((entry: any) => rest === `/attachments/${encodeURIComponent(entry.id)}`);
    if (!file) return missing;
    if (method === "DELETE") { message.attachments = message.attachments.filter((entry: any) => entry !== file); return { status: 204 }; }
    return { status: 200, data: file };
  }
  private pending: { message: Mail; item: any } | null = null;
  private draft(given: Mail, extra: Mail): Mail {
    const at = new Date(Date.parse("2026-06-01T00:00:00Z") + ++this.made * 1000).toISOString();
    return Object.assign(this.add(`draft=${this.made}/x`, { folder: "drafts", from: this.owner, at, isRead: true }), extra, given);
  }
  private ask(asked: Asked) { this.asked.push(asked); return this.answer(asked); }

  fetch = async (url: string, init: any): Promise<Response> => {
    if (url.startsWith("https://outlook.office.com/")) {
      const headers = new Headers(init.headers);
      this.uploads.push({ url, range: headers.get("content-range")!, size: init.body.length, auth: headers.get("authorization") ?? headers.get("x-api-key") });
      const [, end, total] = /-(\d+)\/(\d+)$/.exec(headers.get("content-range")!)!;
      if (Number(end) + 1 === Number(total)) this.pending!.message.attachments.push({ "@odata.type": "#microsoft.graph.fileAttachment", id: "att-big", isInline: false, name: this.pending!.item.name, contentType: this.pending!.item.contentType, size: Number(total) + 200 });
      return new Response("{}", { status: 201 });
    }
    const sent = JSON.parse(init.body);
    if (url !== "https://backend.composio.dev/api/v3.1/tools/execute/proxy" || !sent.endpoint.startsWith(`${GRAPH}/`) || sent.endpoint.includes("?")) throw new Error(`unexpected address ${url} ${sent.endpoint}`);
    if (sent.user_id !== "u" || sent.connected_account_id !== "ca" || init.headers["x-api-key"] !== "k") throw new Error("not signed in");
    const of = (type: string) => Object.fromEntries(sent.parameters.filter((p: any) => p.type === type).map((p: any) => [p.name, p.value]));
    const answer = this.ask({ method: sent.method, path: sent.endpoint.slice(GRAPH.length), query: of("query"), headers: of("header"), body: sent.body });
    return Response.json({ status: answer.status, data: answer.data ?? null });
  };
}
const missing = { status: 404, data: { error: { code: "ErrorItemNotFound", message: "The specified object was not found in the store." } } };
