"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { requestJson, sleep } from "./http";
import type { Content } from "./types";

export type SaveState =
  /** Nothing typed since the page opened. */
  | { kind: "pristine" }
  /** Changes are waiting for the pause after typing. */
  | { kind: "waiting" }
  /** A draft cannot be saved without a recipient. */
  | { kind: "blocked" }
  | { kind: "saving" }
  | { kind: "saved" }
  /** `retryCreate`: the one attempt to create the draft failed, and only the person may ask for another. */
  | { kind: "error"; message: string; retryCreate: boolean }
  /** The email is being sent; it can no longer be changed. */
  | { kind: "locked"; message: string };

type Options = {
  composerId: string;
  /** The draft this editor was opened on, if any. */
  initialDraftId: string | null;
  content: Content;
  inReplyToMessageId?: string;
  /** Milliseconds of quiet after typing before a save. */
  delay?: number;
};

const POLL_MS = 350;
const POLL_LIMIT_MS = 30_000;
const BUSY_RETRIES = 40;
const key = (content: Content) => JSON.stringify([content.to, content.cc, content.subject, content.body, content.identityId]);

/**
 * Autosaves the composer's text as a draft.
 *
 * One save runs at a time. Each save takes a snapshot and its version number;
 * when the save finishes, only that version is marked as saved, so an answer
 * that arrives late can never make newer typing look saved. Edits made while
 * a save runs start the next save when it ends. The server gives this editor
 * at most one new draft (see saveComposerDraft); after that every save
 * updates it.
 */
export function useAutosave({ composerId, initialDraftId, content, inReplyToMessageId, delay = 1000 }: Options) {
  const [state, setState] = useState<SaveState>({ kind: "pristine" });
  const [draftId, setDraftId] = useState<string | null>(initialDraftId);
  const [dirty, setDirty] = useState(false);

  const latest = useRef(content);
  latest.current = content;
  const version = useRef(0);
  const savedVersion = useRef(0);
  const lastKey = useRef(key(content));
  const draft = useRef<string | null>(initialDraftId);
  const sequence = useRef(0);
  const running = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopped = useRef(false);

  const loop = useCallback(async (retryCreate: boolean): Promise<boolean> => {
    let busy = 0;
    while (version.current !== savedVersion.current) {
      if (stopped.current) return false;
      const snapshot = latest.current;
      const snapshotVersion = version.current;
      if (snapshot.to.length === 0) {
        setState({ kind: "blocked" });
        return false;
      }
      setState({ kind: "saving" });
      const creating = !draft.current;
      const reply = await requestJson<{ batchId: string }>("/api/mail/drafts", {
        body: { composerId, revision: ++sequence.current, draftId: initialDraftId ?? undefined, retryCreate: retryCreate || undefined, inReplyToMessageId, ...snapshot },
      });
      if (!reply.ok || !reply.data) {
        if (reply.code === "busy" && busy++ < BUSY_RETRIES) {
          await sleep(600);
          continue;
        }
        if (reply.code === "stale") continue;
        if (reply.code === "sending") setState({ kind: "locked", message: reply.error ?? "This email is being sent." });
        else setState({ kind: "error", message: reply.error ?? "The draft could not be saved.", retryCreate: reply.code === "create_failed" });
        return false;
      }
      retryCreate = false;

      // Follow the request until the worker has written the draft.
      const started = Date.now();
      let outcome: { status: string; draftId: string | null; error: string | null } | null = null;
      while (Date.now() - started < POLL_LIMIT_MS) {
        await sleep(POLL_MS);
        const poll = await requestJson<{ status: string; draftId: string | null; error: string | null }>(`/api/mail/drafts/saves/${encodeURIComponent(reply.data.batchId)}`);
        if (poll.ok && poll.data && (poll.data.status === "done" || poll.data.status === "failed")) {
          outcome = poll.data;
          break;
        }
      }
      if (!outcome) {
        setState({ kind: "error", message: "The draft has not been saved yet: the part of the app that talks to the mailbox is not answering. Your text is still here.", retryCreate: false });
        return false;
      }
      if (outcome.status === "failed" || !outcome.draftId) {
        setState({ kind: "error", message: outcome.error ?? "The draft could not be saved.", retryCreate: creating });
        return false;
      }
      draft.current = outcome.draftId;
      setDraftId(outcome.draftId);
      savedVersion.current = snapshotVersion;
    }
    setDirty(false);
    if (version.current > 0 || draft.current) setState({ kind: "saved" });
    return true;
  }, [composerId, initialDraftId, inReplyToMessageId]);

  /** Save now. Resolves true when everything typed so far is in the mailbox. */
  const save = useCallback((options: { retryCreate?: boolean; force?: boolean } = {}): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    // A send needs a draft even when nothing was typed (a forward sent as it is).
    if (options.force && !draft.current && version.current === savedVersion.current) version.current += 1;
    if (running.current) {
      // Wait for the save in flight, then save whatever changed meanwhile.
      return running.current.then(() => (version.current !== savedVersion.current && !stopped.current ? save(options) : version.current === savedVersion.current));
    }
    const run = loop(options.retryCreate ?? false).finally(() => {
      running.current = null;
    });
    running.current = run;
    return run;
  }, [loop]);

  // Typing: note the change and save after a pause.
  const contentKey = key(content);
  useEffect(() => {
    if (contentKey === lastKey.current) return;
    lastKey.current = contentKey;
    version.current += 1;
    setDirty(true);
    setState((current) => (current.kind === "saving" || current.kind === "locked" ? current : { kind: "waiting" }));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), delay);
  }, [contentKey, delay, save]);

  useEffect(() => {
    stopped.current = false;
    return () => {
      if (timer.current) clearTimeout(timer.current);
      // The editor went away with typing not saved yet (another conversation was opened): save it on the way out.
      if (!stopped.current && version.current !== savedVersion.current && latest.current.to.length > 0) void save();
    };
  }, [save]);

  /** Stop autosaving (before a discard) and wait for a save in flight to end. Returns the draft's id, if one exists. */
  const stop = useCallback(async (): Promise<string | null> => {
    stopped.current = true;
    if (timer.current) clearTimeout(timer.current);
    await running.current?.catch(() => false);
    return draft.current;
  }, []);

  /** Allow saving again after `stop` (the discard was refused). */
  const resume = useCallback(() => {
    stopped.current = false;
  }, []);

  /** After "Undo send": the draft can be edited again. */
  const unlock = useCallback(() => setState((current) => (current.kind === "locked" ? { kind: "saved" } : current)), []);

  return { state, draftId, dirty, changed: version.current > 0, save, stop, resume, unlock };
}
