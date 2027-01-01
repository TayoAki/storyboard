"use client";

import { ATTACHMENT_LIMITS, formatBytes } from "@app/core";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMailRights } from "@/components/mail/Rights";
import {
  Alert, Button, Card, Collapsible, ComposeField, Field, Input, LinkButton, RecipientInput, Row, ShortcutHint, SplitButton, Stack,
  useConfirm, useHotkeys, useToast, type Recipient,
} from "@/components/ui";
import { Attachments } from "./Attachments";
import { checkMode, preSendChecks, type PreSendCheck } from "./checks";
import { ChecksDialog } from "./ChecksDialog";
import { requestJson, sleep } from "./http";
import { SaveStatus } from "./SaveStatus";
import { ScheduleDialog } from "./ScheduleDialog";
import { SendPanel, type PendingSend } from "./SendPanel";
import { SnippetMenu } from "./SnippetMenu";
import { OUTBOX_URL, type ComposerInitial, type Content, type SendJson } from "./types";
import { UndoSetting } from "./UndoSetting";
import { useAutosave } from "./useAutosave";
import { useDraftFiles } from "./useDraftFiles";
import { useLeaveGuard } from "./useLeaveGuard";
import { withSignature } from "./signature";
import { WriteAs } from "./WriteAs";

const asRecipients = (list: string[]): Recipient[] => list.map((email) => ({ email }));
const formatTime = (date: Date) => date.toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

type Plan = { sendAt: Date | null };

/**
 * The editor for an email written by hand. It never sends anything itself:
 * it saves a draft through the worker as you type, and "Send" asks the worker
 * to send exactly that draft after the undo time.
 */
export function Composer({ initial, onLeave }: { initial: ComposerInitial; /** Given when the editor sits inside the conversation: it stays there, shows less, and this closes it. */ onLeave?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [to, setTo] = useState(() => asRecipients(initial.to));
  const [cc, setCc] = useState(() => asRecipients(initial.cc));
  const [showCc, setShowCc] = useState(initial.cc.length > 0);
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  // Until the person chooses, a draft that was opened again keeps who it was from.
  const [identityId, setIdentityId] = useState<string | null | undefined>(initial.draftId ? undefined : initial.identityId);
  const [signatureId, setSignatureId] = useState(() => initial.signatures.find((entry) => initial.body === withSignature(initial.body, entry.body))?.id ?? "");
  const { send: maySend } = useMailRights();
  const [undoSeconds, setUndoSeconds] = useState(initial.undoSeconds);
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [asking, setAsking] = useState<{ checks: PreSendCheck[]; plan: Plan } | null>(null);
  const [scheduling, setScheduling] = useState(false);
  const [notice, setNotice] = useState<{ tone: "bad" | "warn"; title: string; text: string; outbox?: boolean } | null>(null);
  const [gone, setGone] = useState(false);
  const bodyField = useRef<HTMLTextAreaElement>(null);
  const toField = useRef<HTMLDivElement>(null);

  const content: Content = useMemo(() => ({ to: to.map((entry) => entry.email), cc: cc.map((entry) => entry.email), subject, body, ...(identityId === undefined ? {} : { identityId }) }), [to, cc, subject, body, identityId]);
  const latest = useRef(content);
  latest.current = content;
  const autosave = useAutosave({ composerId: initial.composerId, initialDraftId: initial.draftId, content, inReplyToMessageId: initial.inReplyToMessageId });
  const files = useDraftFiles({ composerId: initial.composerId, draftId: autosave.draftId, hasRecipient: to.length > 0, save: autosave.save, bring: initial.bring });
  const locked = pending !== null || preparing || gone;
  const sandbox = initial.provider === "sandbox";

  // Where the cursor starts: in the message when the recipients are already filled in, otherwise in To.
  useEffect(() => {
    if (initial.to.length > 0 && bodyField.current) {
      bodyField.current.focus();
      bodyField.current.setSelectionRange(0, 0);
      bodyField.current.scrollTop = 0;
    } else toField.current?.querySelector<HTMLInputElement>("input[type=text]")?.focus();
  }, [initial.to.length]);

  const inline = onLeave !== undefined;
  const [details, setDetails] = useState(!inline);
  const leave = () => (onLeave ? onLeave() : router.push(initial.returnTo));

  // The draft's id arrives through the autosave hook's state, a render after the save resolves.
  const draftIdRef = useRef(autosave.draftId);
  draftIdRef.current = autosave.draftId;
  const currentDraftId = async () => {
    for (let tries = 0; tries < 20 && !draftIdRef.current; tries++) await sleep(25);
    return draftIdRef.current;
  };

  useLeaveGuard({
    active: (autosave.dirty || files.unsaved) && !locked,
    onLeave: async () => {
      if ((await autosave.save()) && (await files.settle())) return true;
      return confirm({ title: "Leave without saving?", message: latest.current.to.length === 0 ? "A draft needs at least one recipient before it can be saved. What you wrote will be lost." : "The draft could not be saved. What you wrote since the last save will be lost.", confirmLabel: "Leave", cancelLabel: "Keep writing", danger: true });
    },
  });

  /** Runs the checks, then saves and queues the send. `acknowledged` is set once the person pressed "Send anyway". */
  async function send(plan: Plan, acknowledged: string[] | null = null) {
    if (locked) return;
    // Take in an address still being typed, then read the newest text.
    (document.activeElement as HTMLElement | null)?.blur?.();
    await sleep(0);
    const now = latest.current;
    const checks = preSendChecks({ mode: checkMode(initial.threaded, now.body), ...now, threadDomains: initial.threaded ? initial.threadDomains : undefined, attachments: files.count });
    if (checks.length > 0 && (acknowledged === null || checks.some((check) => check.severity === "block"))) return setAsking({ checks, plan });

    setPreparing(true);
    setNotice(null);
    const fail = (title: string, text: string) => {
      setPreparing(false);
      setNotice({ tone: "bad", title, text });
    };
    if (!(await autosave.save({ force: true }))) return fail("Not sent", "The draft could not be saved, so nothing was sent. See the note beside the buttons.");
    const draftId = await currentDraftId();
    if (!(await files.settle())) return fail("Not sent", "Not every file is on the draft yet, so nothing was sent. See the list of files.");
    const sent = latest.current;
    if (!draftId || JSON.stringify(sent) !== JSON.stringify(now)) return fail("Not sent", "The email changed while it was being prepared. Check it and send again.");

    const reply = await requestJson<{ sendId: string; sendAfter: string | null; undoSeconds: number; checks?: PreSendCheck[] }>("/api/mail/compose/send", {
      // The server runs the checks again on the saved draft, but does not count its files. They are on it: `settle` has just made sure.
      body: { draftId, ...sent, acknowledged: [...(acknowledged ?? []), ...(files.count > 0 ? ["mentions_attachment"] : [])], sendAt: plan.sendAt?.toISOString() },
    });
    if (!reply.ok || !reply.data) {
      setPreparing(false);
      if (reply.code === "checks" && Array.isArray(reply.data?.checks)) return setAsking({ checks: reply.data.checks, plan });
      return setNotice({ tone: "bad", title: "Not sent", text: reply.error ?? "The email could not be queued.", outbox: reply.code === "unsettled" || reply.code === "refused" });
    }
    setPreparing(false);
    if (plan.sendAt) {
      setGone(true);
      toast.success(`Scheduled for ${formatTime(plan.sendAt)}`, "It waits in the outbox, where you can cancel or move it.");
      return leave();
    }
    setPending({ sendId: reply.data.sendId, deadline: Date.now() + reply.data.undoSeconds * 1000, undoSeconds: reply.data.undoSeconds });
  }

  function settled(result: SendJson) {
    setPending(null);
    if (result.status === "sent") {
      setGone(true);
      toast.success("Sent", sandbox ? "Sandbox mailbox: it is in Sent, and nothing left this computer." : undefined);
      return leave();
    }
    if (result.status === "unknown") {
      setGone(true);
      return setNotice({ tone: "warn", title: "This email may or may not have been sent", text: "Sending was interrupted. It will not be tried again by itself, so it cannot go out twice. Open the outbox to check and tell the app what happened.", outbox: true });
    }
    autosave.unlock();
    if (result.status === "failed") setNotice({ tone: "bad", title: "Not sent", text: `${result.error ?? "The mailbox refused it."} Your draft is unchanged.` });
    else setNotice({ tone: "warn", title: "The send was cancelled", text: "Your draft is unchanged." });
  }

  async function discard() {
    if (locked) return;
    if (!autosave.changed && !autosave.draftId && files.items.length === 0) return leave();
    const ok = await confirm({ title: "Discard this draft?", message: autosave.draftId ? "The draft is deleted from your mailbox. This cannot be undone." : "What you wrote will be lost.", confirmLabel: "Discard", cancelLabel: "Keep writing", danger: true });
    if (!ok) return;
    setGone(true);
    files.abandon();
    const draftId = await autosave.stop();
    if (draftId) {
      const reply = await requestJson(`/api/mail/drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" });
      if (!reply.ok && reply.status !== 404) {
        autosave.resume();
        setGone(false);
        return toast.error("Could not discard the draft", reply.error ?? undefined);
      }
    }
    toast.success("Draft discarded");
    leave();
  }

  async function saveAndClose() {
    if (!autosave.changed && !autosave.dirty && !files.unsaved) return leave();
    if ((await autosave.save({ force: files.items.length > 0 })) && (await files.settle())) {
      setGone(true);
      toast.success("Saved to Drafts");
      return leave();
    }
    if (latest.current.to.length === 0) toast.error("Not saved", "A draft needs at least one recipient under To.");
    else if (files.unsaved) toast.error("Not every file is saved", "See the list of files.");
  }

  function chooseSignature(id: string) {
    setSignatureId(id);
    setBody((current) => withSignature(current, initial.signatures.find((entry) => entry.id === id)?.body ?? null));
  }
  function chooseIdentity(id: string | null) {
    setIdentityId(id);
    const own = initial.identities.find((entry) => entry.id === id)?.signatureId;
    if (own) chooseSignature(own);
  }

  function insertSnippet(text: string) {
    const field = bodyField.current;
    const start = field?.selectionStart ?? 0;
    const end = field?.selectionEnd ?? start;
    setBody((current) => `${current.slice(0, start)}${text}${current.slice(end)}`);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + text.length, start + text.length);
    });
  }

  /** Escape: with nothing changed it just closes; with changes it asks before discarding. An open menu or tooltip takes the key first. */
  function escape() {
    if (document.querySelector(".ui-floating")) return;
    if (!autosave.changed && !files.unsaved) return leave();
    void discard();
  }
  useHotkeys({ "mod+enter": () => maySend && void send({ sendAt: null }), escape }, { allowInInputs: true, enabled: !locked });

  if (pending) {
    return (
      <SendPanel pending={pending} content={content} sandbox={sandbox} onSettled={settled} onUndone={() => { setPending(null); autosave.unlock(); toast.success("Send undone", "Your draft is open again."); }} />
    );
  }

  const sendLabel = undoSeconds > 0 ? "Send" : "Send now";
  return (
    <Stack gap={inline ? 3 : 5}>
      {notice && (
        <Alert tone={notice.tone} title={notice.title} actions={notice.outbox ? <LinkButton size="sm" href={OUTBOX_URL}>Open the outbox</LinkButton> : undefined}>
          {notice.text}
        </Alert>
      )}
      <Card>
        <form onSubmit={(event) => event.preventDefault()} aria-label="Email">
          <Stack gap={inline ? 3 : 4}>
            {details && <WriteAs initial={initial} identityId={identityId === undefined ? initial.identityId : identityId} signatureId={signatureId} disabled={locked} onIdentity={chooseIdentity} onSignature={chooseSignature} />}
            <div ref={toField}>
              <Field label="To" required>
                <RecipientInput value={to} onChange={setTo} placeholder="name@example.com" max={50} disabled={locked} />
              </Field>
            </div>
            {showCc ? (
              <Field label="Cc" optional hint="Everyone on To and Cc sees these addresses.">
                <RecipientInput value={cc} onChange={setCc} max={50} disabled={locked} />
              </Field>
            ) : (
              <Row gap={1}>
                <Button size="sm" variant="ghost" icon="plus" onClick={() => setShowCc(true)} disabled={locked}>Add Cc</Button>
                {!details && <Button size="sm" variant="ghost" icon="edit" onClick={() => setDetails(true)} disabled={locked}>Subject and sender</Button>}
              </Row>
            )}
            {details && <Field label="Subject">
              <Input value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={1000} disabled={locked} autoComplete="off" />
            </Field>}
            <Field label="Message" hint="Plain text.">
              <ComposeField ref={bodyField} value={body} onChange={setBody} minRows={inline ? 6 : 10} maxRows={inline ? 16 : 28} maxLength={200_000} disabled={locked} toolbar={<SnippetMenu onInsert={insertSnippet} disabled={locked} />} />
            </Field>
            <Attachments files={files} disabled={locked} hasRecipient={to.length > 0} />
            <Row justify="between" gap={3} align="center">
              <Row gap={2}>
                {maySend && <SplitButton variant="primary" icon="send" loading={preparing} disabled={locked && !preparing} menuLabel="More ways to send" onClick={() => void send({ sendAt: null })} items={[{ label: "Send later…", icon: "clock", onSelect: () => setScheduling(true) }]}>
                  {sendLabel}
                </SplitButton>}
                <Button onClick={() => void saveAndClose()} disabled={locked}>Save and close</Button>
                <Button variant="ghost" icon="trash" onClick={() => void discard()} disabled={locked}>Discard</Button>
              </Row>
              <SaveStatus state={autosave.state} hasDraft={!!autosave.draftId} onRetry={(retryCreate) => void autosave.save({ retryCreate })} />
            </Row>
            <Row gap={4}>
              {maySend ? <ShortcutHint keys="mod+enter">Send</ShortcutHint> : <span className="ui-muted">In this mailbox only the owner and admins send. Save the draft, and one of them can send it.</span>}
              <ShortcutHint keys="escape">Discard</ShortcutHint>
            </Row>
          </Stack>
        </form>
      </Card>

      {!inline && <Collapsible title="Sending options and limits" meta={undoSeconds > 0 ? `${undoSeconds} seconds to undo` : "No undo time"}>
        <Stack gap={4}>
          <UndoSetting value={undoSeconds} onSaved={setUndoSeconds} />
          <ul className="ui-muted" style={{ margin: 0, paddingLeft: "var(--s-4)" }}>
            <li>After you press Send, the email waits for the undo time, then leaves. It cannot be called back after that.</li>
            <li>“Send later” holds an email for up to 24 hours.</li>
            <li>There is no Bcc: the mailbox connection this app uses has no field for it yet.</li>
            <li>{`Up to ${ATTACHMENT_LIMITS.filesPerEmail} files, ${formatBytes(ATTACHMENT_LIMITS.email)} together. Programs and scripts are refused. A forward takes the original’s files along; remove the ones you do not want to pass on.`}</li>
            <li>The text is plain (no bold, links or images).</li>
            <li>Replies go to the sender’s address; a separate “reply to” address set by the sender is not read yet.</li>
            <li>{sandbox ? "This account is the sandbox mailbox: drafts and sent mail are stored in this app only, and nothing is delivered to anyone." : "Sending through a connected Gmail account is written from the provider’s documentation and has not been tried against a live mailbox yet. Check your Sent folder after your first email."}</li>
          </ul>
        </Stack>
      </Collapsible>}

      <ChecksDialog
        checks={asking?.checks ?? null}
        sendLabel={asking?.plan.sendAt ? "Schedule anyway" : "Send anyway"}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const current = asking!;
          setAsking(null);
          void send(current.plan, current.checks.map((check) => check.code));
        }}
      />
      <ScheduleDialog open={scheduling} onClose={() => setScheduling(false)} onChoose={(when) => { setScheduling(false); void send({ sendAt: when }); }} />
    </Stack>
  );
}
