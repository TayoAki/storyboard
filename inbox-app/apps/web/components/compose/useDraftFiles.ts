"use client";

import { ATTACHMENT_LIMITS, cleanFileName, fileProblem, formatBytes } from "@app/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { uploadFile } from "@/lib/upload";
import { requestJson, sleep } from "./http";

/**
 * uploading: on its way to the app. held: with the app, not on the draft yet.
 * attached: on the draft in the mailbox. removing: being taken off.
 * failed: not on the draft, `error` says why.
 */
export type DraftFile = { key: string; name: string; size: number; state: "uploading" | "held" | "attached" | "removing" | "failed"; share?: number; uploadId?: string; attachmentId?: string; error?: string };
type ServerFile = { id: string; name: string; type: string; size: number };
type Options = { composerId: string; draftId: string | null; hasRecipient: boolean; save: (options?: { force?: boolean }) => Promise<boolean>; /** Files of the email being forwarded, to be taken along. */ bring?: { messageId: string; files: { id: string; name: string; size: number }[] } };

/**
 * The files of the email being written. A file is uploaded as soon as it is
 * chosen, and put on the draft as soon as there is one. What counts as
 * attached is only ever what the mailbox says the draft carries.
 */
export function useDraftFiles({ composerId, draftId, hasRecipient, save, bring }: Options) {
  const [items, setItems] = useState<DraftFile[]>([]);
  const list = useRef<DraftFile[]>([]);
  const uploads = useRef(new Map<string, { cancel: () => void; done: Promise<unknown> }>());
  const draft = useRef(draftId);
  draft.current = draftId;
  const running = useRef<Promise<boolean> | null>(null);
  const abandoned = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** True while it is not known what an opened draft carries. Then nothing may be sent. */
  const unread = useRef(draftId !== null);

  const change = useCallback((next: (now: DraftFile[]) => DraftFile[]) => {
    list.current = next(list.current);
    setItems(list.current);
  }, []);
  const patch = useCallback((key: string, values: Partial<DraftFile>) => change((now) => now.map((file) => (file.key === key ? { ...file, ...values } : file))), [change]);

  /** Bring the attached files in line with what the draft really carries. */
  const read = useCallback(async (id: string) => {
    const reply = await requestJson<{ files: ServerFile[] }>(`/api/mail/draft-files/${encodeURIComponent(id)}`);
    if (!reply.ok || !reply.data) return false;
    const files = reply.data.files;
    unread.current = false;
    change((now) => [...files.map((file) => ({ key: file.id, name: file.name, size: file.size, state: "attached" as const, attachmentId: file.id })), ...now.filter((file) => file.state === "uploading" || file.state === "held" || file.state === "failed")]);
    return true;
  }, [change]);

  // A draft that was opened again may carry files already.
  const opened = useRef(draftId);
  const reading = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    if (!opened.current) return;
    reading.current = read(opened.current);
    void reading.current.then((ok) => !ok && setProblem("The files on this draft could not be read. Reload the page before sending."));
  }, [read]);

  // A forward takes the original's files along: copied on the server, then like any other file here.
  const brought = useRef(false);
  useEffect(() => {
    if (!bring || brought.current) return;
    brought.current = true;
    for (const file of bring.files) {
      const key = `along-${file.id}`;
      change((all) => [...all, { key, name: file.name, size: file.size, state: "uploading", share: 0.5 }]);
      const stop = { cancelled: false };
      const done = requestJson<{ upload: { id: string; name: string; size: number } }>("/api/mail/uploads/from-message", { body: { composerId, messageId: bring.messageId, attachmentId: file.id } }).then((reply) => {
        uploads.current.delete(key);
        if (reply.ok && reply.data && stop.cancelled) return void requestJson(`/api/mail/uploads/${encodeURIComponent(reply.data.upload.id)}`, { method: "DELETE" });
        if (reply.ok && reply.data) patch(key, { state: "held", uploadId: reply.data.upload.id, name: reply.data.upload.name, size: reply.data.upload.size });
        else patch(key, { state: "failed", error: reply.error ?? "The file could not be taken along." });
      });
      uploads.current.set(key, { cancel: () => (stop.cancelled = true), done });
    }
  }, [bring, change, composerId, patch]);

  /** One change to the draft's files: everything held goes on, everything being removed comes off. */
  const sync = useCallback(async (): Promise<boolean> => {
    for (let round = 0; round < 6; round++) {
      const held = list.current.filter((file) => file.state === "held");
      const leaving = list.current.filter((file) => file.state === "removing");
      if (held.length === 0 && leaving.length === 0) return true;
      if (!draft.current && !(await save({ force: true }))) return false;
      for (let tries = 0; tries < 20 && !draft.current; tries++) await sleep(25);
      const id = draft.current;
      if (!id) return false;
      const back = (error: string) => {
        change((now) => now.map((file) => (held.some((other) => other.key === file.key) ? { ...file, state: "failed" as const, error } : leaving.some((other) => other.key === file.key) ? { ...file, state: "attached" as const, error } : file)));
        return false;
      };
      const body = { keep: list.current.filter((file) => file.state === "attached").map((file) => file.attachmentId!), uploadIds: held.map((file) => file.uploadId!) };
      let reply = await requestJson<{ batchId: string }>(`/api/mail/draft-files/${encodeURIComponent(id)}`, { method: "PUT", body });
      // The text is being saved right now: the two take turns.
      for (let tries = 0; tries < 40 && !reply.ok && reply.code === "busy" && !abandoned.current; tries++) {
        await sleep(500);
        reply = await requestJson<{ batchId: string }>(`/api/mail/draft-files/${encodeURIComponent(id)}`, { method: "PUT", body });
      }
      if (!reply.ok || !reply.data) return back(reply.error ?? "The file could not be attached.");
      const started = Date.now();
      let status = "queued";
      let error: string | null = null;
      while (Date.now() - started < 60_000 && status !== "done" && status !== "failed") {
        await sleep(300);
        const poll = await requestJson<{ status: string; error: string | null }>(`/api/mail/drafts/saves/${encodeURIComponent(reply.data.batchId)}`);
        if (poll.ok && poll.data) ({ status, error } = poll.data);
      }
      if (status !== "done") return back(error ?? "The part of the app that talks to the mailbox is not answering.");
      change((now) => now.filter((file) => !held.some((other) => other.key === file.key) && !leaving.some((other) => other.key === file.key)));
      if (!(await read(id))) return back("The draft could not be read again. Reload the page before sending.");
    }
    return false;
  }, [change, read, save]);

  /** Run `sync` once at a time; whatever changed meanwhile is picked up by its next round. */
  const push = useCallback((): Promise<boolean> => (running.current ??= sync().finally(() => (running.current = null))), [sync]);

  /** Wait until every file is where it should be. False when one is not: then the email must not be sent. */
  const settle = useCallback(async (): Promise<boolean> => {
    // Someone may press Send before it is known what an opened draft carries: wait for that, and ask once more if it failed.
    await reading.current;
    if (unread.current && opened.current && (await read(opened.current))) setProblem(null);
    await Promise.all([...uploads.current.values()].map((upload) => upload.done));
    if (running.current) await running.current;
    const ok = await push();
    return ok && !unread.current && list.current.every((file) => file.state === "attached");
  }, [push, read]);

  // With a recipient there can be a draft, and then held files go on it by themselves.
  const waiting = items.some((file) => file.state === "held" || file.state === "removing");
  useEffect(() => {
    if (waiting && hasRecipient && !abandoned.current) void push();
  }, [waiting, hasRecipient, push]);

  function add(chosen: File[]) {
    setProblem(null);
    for (const file of chosen) {
      const name = cleanFileName(file.name);
      const now = list.current.filter((other) => other.state !== "failed" && other.state !== "removing");
      const refused =
        fileProblem({ name, size: file.size }) ??
        (now.length >= ATTACHMENT_LIMITS.filesPerEmail ? `An email can carry up to ${ATTACHMENT_LIMITS.filesPerEmail} files, so “${name}” was not added.` : null) ??
        (now.reduce((sum, other) => sum + other.size, file.size) > ATTACHMENT_LIMITS.email ? `The files of one email can be up to ${formatBytes(ATTACHMENT_LIMITS.email)} together, so “${name}” was not added.` : null);
      if (refused) {
        setProblem(refused);
        continue;
      }
      const key = `new-${crypto.randomUUID()}`;
      change((all) => [...all, { key, name, size: file.size, state: "uploading", share: 0 }]);
      const upload = uploadFile<{ upload: { id: string; name: string; size: number } }>(`/api/mail/uploads?composerId=${encodeURIComponent(composerId)}&name=${encodeURIComponent(name)}`, file, (share) => patch(key, { share }));
      const done = upload.done.then((reply) => {
        uploads.current.delete(key);
        if (reply.ok) patch(key, { state: "held", uploadId: reply.data.upload.id, name: reply.data.upload.name, size: reply.data.upload.size });
        else patch(key, { state: "failed", error: reply.error });
      });
      uploads.current.set(key, { cancel: upload.cancel, done });
    }
  }

  function remove(file: DraftFile) {
    setProblem(null);
    if (file.state === "attached") return patch(file.key, { state: "removing", error: undefined });
    uploads.current.get(file.key)?.cancel();
    if (file.uploadId) void requestJson(`/api/mail/uploads/${encodeURIComponent(file.uploadId)}`, { method: "DELETE" });
    change((now) => now.filter((other) => other.key !== file.key));
  }

  /** The file is with the app but could not be put on the draft: try that part again. */
  const retry = (file: DraftFile) => patch(file.key, { state: "held", error: undefined });

  function abandon() {
    abandoned.current = true;
    for (const upload of uploads.current.values()) upload.cancel();
    for (const file of list.current) if (file.uploadId) void requestJson(`/api/mail/uploads/${encodeURIComponent(file.uploadId)}`, { method: "DELETE" });
  }

  return {
    items, problem, add, remove, retry, settle, abandon,
    /** Files that will go with the email. */
    count: items.filter((file) => file.state !== "failed" && file.state !== "removing").length,
    /** Something here is not on the draft yet. */
    unsaved: items.some((file) => file.state !== "attached"),
  };
}
