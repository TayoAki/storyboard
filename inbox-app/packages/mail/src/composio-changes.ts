import { ChangesTooOld, isPosition, laterPosition, type MailChange, type MailChangePage } from "./changes";
import { isMissing, STATE_LABELS } from "./composio-parse";

/**
 * Reading Gmail's history records. Written from Gmail's documented format
 * (`history[].labelsAdded[].message` with `labelIds`), which Composio's
 * reference describes only as "data". Not run against a live project.
 */
const list = (value: any): any[] => (Array.isArray(value) ? value : []);
const idsIn = (entry: any): string[] => list(entry?.labelIds ?? entry?.label_ids).map(String);
const messageOf = (entry: any) => ({ id: String(entry?.message?.id ?? entry?.message?.messageId ?? ""), threadId: String(entry?.message?.threadId ?? entry?.message?.thread_id ?? "") });

export const historyRecords = (data: any): any[] => list(data?.history ?? data?.response_data?.history);
export const historyId = (data: any): string | null => {
  const id = data?.historyId ?? data?.history_id ?? data?.response_data?.historyId;
  return id === undefined || id === null || !/^\d+$/.test(String(id)) ? null : String(id);
};

/**
 * The changes in one history record, in the app's words.
 * - A message that arrived in the same record is skipped: the labels it came
 *   with (from the user's Gmail filters, say) are not a change to it.
 * - Moving to the bin takes a message out of the inbox too. That is deleting,
 *   not archiving, so nothing is reported for it.
 * - Spam is one change, not "spam" and "archived".
 */
export function changesInRecord(record: any, labelName: (id: string) => string | null): MailChange[] {
  const position = String(record?.id ?? "");
  if (!/^\d+$/.test(position)) return [];
  const arrived = new Set(list(record.messagesAdded ?? record.messages_added).map((entry) => messageOf(entry).id));
  const messages = new Map<string, { threadId: string; added: Set<string>; removed: Set<string> }>();
  const note = (entries: any[], side: "added" | "removed") => {
    for (const entry of entries) {
      const { id, threadId } = messageOf(entry);
      if (!id || arrived.has(id)) continue;
      const seen = messages.get(id) ?? { threadId, added: new Set<string>(), removed: new Set<string>() };
      for (const label of idsIn(entry)) seen[side].add(label);
      messages.set(id, seen);
    }
  };
  note(list(record.labelsAdded ?? record.labels_added), "added");
  note(list(record.labelsRemoved ?? record.labels_removed), "removed");

  const changes: MailChange[] = [];
  for (const [messageId, { threadId, added, removed }] of messages) {
    const push = (op: MailChange["op"], label?: string) => changes.push({ position, messageId, threadId, op, ...(label !== undefined ? { label } : {}) });
    for (const id of removed) if (!STATE_LABELS.has(id) && labelName(id) !== null) push("remove_label", labelName(id)!);
    for (const id of added) if (!STATE_LABELS.has(id) && labelName(id) !== null) push("add_label", labelName(id)!);
    if (added.has("TRASH") || removed.has("TRASH") || added.has("SENT") || removed.has("DRAFT")) continue;
    if (added.has("SPAM")) push("mark_spam");
    else if (removed.has("SPAM")) push("unmark_spam");
    else if (added.has("INBOX")) push("unarchive");
    else if (removed.has("INBOX")) push("archive");
  }
  return changes;
}

/** The emails that became read or unread in one history record. */
export function readsInRecord(record: any): { messageId: string; read: boolean }[] {
  const arrived = new Set(list(record?.messagesAdded ?? record?.messages_added).map((entry) => messageOf(entry).id));
  const of = (entries: any[], read: boolean) => entries.filter((entry) => idsIn(entry).includes("UNREAD")).map((entry) => ({ messageId: messageOf(entry).id, read }));
  return [...of(list(record?.labelsRemoved ?? record?.labels_removed), true), ...of(list(record?.labelsAdded ?? record?.labels_added), false)].filter((one) => one.messageId && !arrived.has(one.messageId));
}

type Call = (tool: string, args: Record<string, unknown>) => Promise<any>;

/** GMAIL_LIST_HISTORY, page by page. An expired position is a 404 (or a 400 for one Gmail never gave out). */
export async function readHistory(call: Call, labels: () => Promise<Map<string, { name: string }>>, since: string, limit: number): Promise<MailChangePage> {
  if (!isPosition(since)) throw new ChangesTooOld(since);
  const changes: MailChange[] = [];
  const reads: { messageId: string; read: boolean }[] = [];
  let position = since;
  let pageToken: string | undefined;
  let names: Map<string, { name: string }> | null = null;
  for (let page = 0; page < 10; page++) {
    let data: any;
    try {
      data = await call("GMAIL_LIST_HISTORY", { start_history_id: since, max_results: Math.max(1, Math.min(500, limit)), ...(pageToken ? { page_token: pageToken } : {}) });
    } catch (error) {
      if (isMissing(error) || /historyIdTooOld|invalidArgument/i.test(String(error))) throw new ChangesTooOld(since);
      throw error;
    }
    const records = historyRecords(data);
    if (records.length > 0) names ??= await labels();
    for (const record of records) {
      // A label that has since been deleted has no name any more: that change is left out.
      changes.push(...changesInRecord(record, (id) => names!.get(id)?.name ?? null));
      reads.push(...readsInRecord(record));
      if (isPosition(String(record?.id))) position = laterPosition(position, String(record.id));
    }
    pageToken = data.nextPageToken || data.response_data?.nextPageToken || undefined;
    // Only on the last page does the mailbox's own position cover everything read; before that, the last record does.
    if (!pageToken) return { changes, reads, position: laterPosition(position, historyId(data) ?? position), more: false };
  }
  return { changes, reads, position, more: true };
}
