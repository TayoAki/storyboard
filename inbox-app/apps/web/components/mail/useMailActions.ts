"use client";

import { useCallback, useRef, useState } from "react";
import { apiRequest, useShell, useToast } from "@/components/ui";
import { describeChange } from "./list-state";
import { senderNames, type Batch, type MailAction, type ThreadRow } from "./types";
import type { ThreadList } from "./useThreadList";

const CHUNK = 500;
const WAIT_MS = 90_000;

export type Progress = { title: string; done: number; total: number } | null;
/** What this needs from the list on screen. A page without a list passes one that does nothing. */
export type ActionList = Pick<ThreadList, "listKey" | "refresh" | "applyNow" | "settle" | "restore">;
type Target = Pick<ThreadRow, "threadId"> & Partial<ThreadRow>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Follows a batch until it reaches one of the wanted states. Null when it took too long or could not be read. */
async function follow(batchId: string, until: Batch["status"][], onProgress?: (batch: Batch) => void): Promise<Batch | null> {
  const started = Date.now();
  let delay = 250;
  while (Date.now() - started < WAIT_MS) {
    const result = await apiRequest<{ batch: Batch }>(`/api/mail/batches/${encodeURIComponent(batchId)}`, { method: "GET" });
    if (result.ok) {
      onProgress?.(result.data.batch);
      if (until.includes(result.data.batch.status)) return result.data.batch;
    } else if (!/reach the server/.test(result.error)) return null;
    await sleep(delay);
    delay = Math.min(1500, delay * 1.4);
  }
  return null;
}

/**
 * Makes changes to conversations. Each change is sent to the server as a
 * batch for the worker; the list shows it at once, the batch is followed
 * until the mailbox has caught up, failures are put back and reported, and a
 * finished change can be undone as a whole.
 */
export function useMailActions(list: ActionList, hooks: { onSettled?: (threadIds: string[], quiet: boolean) => void } = {}) {
  const toast = useToast();
  const { refreshBadges } = useShell();
  const [progress, setProgress] = useState<Progress>(null);
  const latest = useRef({ list, hooks });
  latest.current = { list, hooks };

  const after = useCallback((ids: string[], quiet = false) => {
    void latest.current.list.refresh();
    refreshBadges();
    latest.current.hooks.onSettled?.(ids, quiet);
  }, [refreshBadges]);

  const undo = useCallback(async (batchIds: string[], snapshot: Target[], title: string, listKey?: string) => {
    const ids = snapshot.map((row) => row.threadId);
    const results = await Promise.all(batchIds.map((id) => apiRequest(`/api/mail/batches/${encodeURIComponent(id)}/undo`)));
    const refused = results.find((result) => !result.ok);
    if (refused && results.every((result) => !result.ok)) {
      toast.error("Could not undo", refused.error ?? undefined);
      return false;
    }
    latest.current.list.restore(snapshot.filter((row): row is ThreadRow => row.subject !== undefined), listKey);
    const finished = await Promise.all(batchIds.map((id) => follow(id, ["undone", "done"])));
    const left = finished.filter((batch) => batch?.status !== "undone").length;
    if (left > 0) toast.error("Part of the change could not be undone", "Open Recent changes to try again.");
    else toast.success("Undone", title);
    after(ids);
    return left === 0;
  }, [after, toast]);

  /**
   * Run one change on a set of conversations. `quiet` is for the "mark read"
   * that opening a conversation makes: no toast, and it is kept out of the
   * recent changes list (it can be reversed with "Mark unread").
   */
  const perform = useCallback(async (action: MailAction, targets: Target[], options: { quiet?: boolean } = {}): Promise<(() => void) | undefined> => {
    if (targets.length === 0) return;
    const ids = targets.map((row) => row.threadId);
    const title = describeChange(action, ids.length);
    // The rows belong to the list they were taken from: by the time a change fails or is undone, another view may be open.
    const listKey = latest.current.list.listKey();
    latest.current.list.applyNow(ids, action);
    const large = ids.length > 20 && !options.quiet;
    if (large) setProgress({ title, done: 0, total: ids.length });

    const batchIds: string[] = [];
    const notSent: string[] = [];
    let sendError: string | null = null;
    for (let start = 0; start < ids.length; start += CHUNK) {
      const chunk = ids.slice(start, start + CHUNK);
      const sent = await apiRequest<{ batchId: string }>("/api/mail/ops", { body: { action: action.op, label: action.label, threadIds: chunk, opened: options.quiet || undefined } });
      if (sent.ok) batchIds.push(sent.data.batchId);
      else {
        notSent.push(...chunk);
        sendError = sent.error;
      }
    }

    const seen = new Map<string, number>();
    const batches = await Promise.all(batchIds.map((id) => follow(id, ["done"], (batch) => {
      seen.set(batch.id, batch.processed);
      if (large) setProgress({ title, done: [...seen.values()].reduce((sum, n) => sum + n, 0), total: ids.length });
    })));
    if (large) setProgress(null);
    latest.current.list.settle(ids, action);

    const failures = batches.flatMap((batch) => (batch?.items ?? []).filter((item) => item.status === "failed"));
    const slow = batches.filter((batch) => batch === null).length;
    const failedIds = new Set([...notSent, ...failures.map((item) => item.target.id)]);
    if (failedIds.size > 0) latest.current.list.restore(targets.filter((row): row is ThreadRow => failedIds.has(row.threadId) && row.subject !== undefined), listKey);
    after(ids, !!options.quiet);

    if (failedIds.size > 0) {
      const reason = failures[0]?.error ?? sendError ?? "The mailbox refused the change.";
      toast.error(ids.length === 1 ? "That change could not be made" : `${failedIds.size.toLocaleString("en")} of ${ids.length.toLocaleString("en")} could not be changed`, `${reason}${failures.length > 1 ? " Open Recent changes for the full list." : ""}`);
    }
    if (options.quiet) return;
    if (slow > 0) {
      toast({ title: "Still working", description: "The mailbox is taking longer than usual. The change will show up when it is done; Recent changes has its progress.", tone: "warn" });
      return;
    }
    const undoable = batches.filter((batch): batch is Batch => !!batch?.undoable).map((batch) => batch.id);
    const changed = ids.length - failedIds.size;
    if (changed === 0) return;
    if (undoable.length === 0) {
      toast({ title: "Nothing needed changing", description: "These conversations were already that way." });
      return;
    }
    const okRows = targets.filter((row) => !failedIds.has(row.threadId));
    const takeBack = () => void undo(undoable, okRows, describeChange(action, changed), listKey);
    const shown = toast({ title: describeChange(action, changed), tone: "good", duration: 9000, action: { label: "Undo", hint: "Z", onClick: () => { last.current = null; takeBack(); } } });
    return () => { toast.dismiss(shown); takeBack(); };
  }, [after, toast, undo]);
  /** The latest change, still on its way or done: what "z" takes back. */
  const last = useRef<Promise<(() => void) | undefined> | null>(null);
  const run = useCallback((action: MailAction, targets: Target[], options: { quiet?: boolean } = {}) => {
    const job = perform(action, targets, options);
    if (!options.quiet) last.current = job;
    return job;
  }, [perform]);
  const undoLast = useCallback(async () => {
    const job = last.current;
    last.current = null;
    const takeBack = await job;
    if (takeBack) takeBack();
    else toast({ title: "Nothing to undo" });
  }, [toast]);

  /** Conversations that were just snoozed: out of the list at once, and back in it if the mailbox refused. */
  const snoozed = useCallback(async (batchId: string, targets: Target[]) => {
    const ids = targets.map((row) => row.threadId);
    const action: MailAction = { op: "archive" };
    const listKey = latest.current.list.listKey();
    latest.current.list.applyNow(ids, action);
    const batch = await follow(batchId, ["done"]);
    latest.current.list.settle(ids, action);
    const failed = new Set((batch?.items ?? []).filter((item) => item.status === "failed").map((item) => item.target.id));
    if (failed.size > 0) {
      latest.current.list.restore(targets.filter((row): row is ThreadRow => failed.has(row.threadId) && row.subject !== undefined), listKey);
      toast.error(failed.size === 1 ? "One conversation could not be taken out of the inbox" : `${failed.size} conversations could not be taken out of the inbox`, "The mailbox refused the change. See Snoozed for the list.");
    }
    after(ids);
  }, [after, toast]);

  /** Snoozes until a moment that was named, without the dialog. Undo brings them back now. The batch is for `snoozed`. */
  const snoozeUntil = useCallback(async (targets: Target[], until: string): Promise<{ batchId: string; undo: Promise<() => void> } | null> => {
    const result = await apiRequest<{ batchId: string; ids: string[]; until: string }>("/api/mail/snoozes", { body: { until, threads: targets.map((row) => ({ threadId: row.threadId, subject: row.subject, who: row.participants ? senderNames(row.participants) : undefined })) } });
    if (!result.ok) {
      toast.error("Could not snooze", result.error);
      return null;
    }
    const listKey = latest.current.list.listKey();
    const undoIt = Promise.resolve(() => void (async () => {
      const back = await Promise.all(result.data.ids.map((id) => apiRequest(`/api/mail/snoozes/${encodeURIComponent(id)}`, { method: "DELETE" })));
      if (back.some((entry) => !entry.ok)) return void toast.error("Could not undo", "Look under Snoozed.");
      latest.current.list.restore(targets.filter((row): row is ThreadRow => row.subject !== undefined), listKey);
      toast.success("Undone", "Back in the inbox.");
      after(targets.map((row) => row.threadId));
    })());
    last.current = undoIt;
    return { batchId: result.data.batchId, undo: undoIt };
  }, [after, toast]);

  /** Undo a batch from the recent changes panel, where the rows it touched are not known. */
  const undoBatch = useCallback(async (batch: Batch) => {
    const undone = await undo([batch.id], (batch.items ?? []).map((item) => ({ threadId: item.target.id })), batch.label ?? "The change was put back.");
    // Rows further down than the first page may have changed too.
    void latest.current.list.refresh("replace");
    return undone;
  }, [undo]);

  return { run, snoozed, snoozeUntil, undoBatch, undoLast, progress };
}

export type MailActions = ReturnType<typeof useMailActions>;
