"use client";

import { describeCleanupAction, formatDay, visibleJson } from "@app/core";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, type ReactNode } from "react";
import type { CompanionCard, MailChange } from "@/lib/companion/cards";
import { Badge, Button, Icon, apiRequest, useShell, type IconName } from "@/components/ui";
import type { Batch } from "@/components/mail/types";
import { AppLogo } from "@/components/apps/AppLogo";
import { fenced, OUTSIDE } from "@/lib/companion/outside";
import { BrowserView } from "./BrowserView";

/**
 * What the assistant suggests, as a card with a button. The button calls the
 * same address as the ordinary screens do. What came of it is written back into
 * the conversation, so that the assistant knows and a card cannot be used twice.
 */
export type Outcome = { status: "done" | "dismissed"; text: string; href?: string; link?: string; /** The batch of mail changes this made, while it can be undone. */ batchId?: string; /** What an app answered, as text. */ answer?: string };
export type CardNote = (change: { outcome?: Outcome; runId?: string; result?: string }) => void;

const CHANGE: Record<MailChange, { title: (n: string, label?: string) => string; button: string; done: string; icon: IconName }> = {
  archive: { title: (n) => `Archive ${n}`, button: "Archive", done: "Archived.", icon: "archive" },
  unarchive: { title: (n) => `Move ${n} back to the inbox`, button: "Move to inbox", done: "Moved to the inbox.", icon: "inbox" },
  mark_read: { title: (n) => `Mark ${n} as read`, button: "Mark read", done: "Marked read.", icon: "check" },
  mark_unread: { title: (n) => `Mark ${n} as unread`, button: "Mark unread", done: "Marked unread.", icon: "mail" },
  star: { title: (n) => `Star ${n}`, button: "Star", done: "Starred.", icon: "star" },
  unstar: { title: (n) => `Remove the star from ${n}`, button: "Remove star", done: "Star removed.", icon: "star" },
  add_label: { title: (n, label) => `Label ${n} “${label}”`, button: "Add label", done: "Labelled.", icon: "tag" },
  remove_label: { title: (n, label) => `Remove “${label}” from ${n}`, button: "Remove label", done: "Label removed.", icon: "tag" },
};
const conversations = (n: number) => (n === 1 ? "1 conversation" : `${n} conversations`);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** What a spoken yes may accept: changes that can be undone, a draft, a preview. Rules and the web browser need a press. */
const BY_VOICE = new Set<CompanionCard["kind"]>(["mail", "task", "email", "cleanup"]);
type Result = { ok: true; outcome: Outcome } | { ok: false; error: string };

/** Ask for a state until it is settled. The worker does the work, so an answer can take a few seconds. */
async function follow<T>(url: string, settled: (data: T) => Result | null, seconds = 30): Promise<Result | null> {
  for (const until = Date.now() + seconds * 1000; Date.now() < until; await wait(700)) {
    const answer = await apiRequest<T>(url, { method: "GET" });
    const result = answer.ok ? settled(answer.data) : null;
    if (result) return result;
  }
  return null;
}

async function carryOut(card: CompanionCard): Promise<Result> {
  if (card.kind === "mail") {
    const asked = await apiRequest<{ batchId: string }>("/api/mail/ops", { body: { action: card.action, threadIds: card.threads.map((thread) => thread.id), ...(card.label ? { label: card.label } : {}) } });
    if (!asked.ok) return asked;
    const { batchId } = asked.data;
    const made = await follow<{ batch: Batch }>(`/api/mail/batches/${encodeURIComponent(batchId)}`, ({ batch }) => {
      if (batch.status !== "done") return null;
      if (batch.failed) return batch.done ? { ok: true, outcome: { status: "done", text: `${batch.done} done, ${batch.failed} failed.`, batchId } } : { ok: false, error: "The mailbox did not accept this change." };
      return { ok: true, outcome: { status: "done", text: batch.done ? CHANGE[card.action].done : "It was like that already.", ...(batch.undoable ? { batchId } : {}) } };
    });
    return made ?? { ok: true, outcome: { status: "done", text: "Queued. It is taking longer than usual.", batchId } };
  }
  if (card.kind === "task") {
    const made = await apiRequest("/api/tasks", {
      body: { fields: { title: card.title, notes: card.notes, priority: card.priority, projectId: null, assigneeId: null, dueDay: card.dueDay, dueTime: null, planDay: null, minutes: null, remind: "none", remindDay: null, remindTime: null, repeat: null }, ...(card.message ? { messageId: card.message.id } : {}) },
    });
    return made.ok ? { ok: true, outcome: { status: "done", text: "Task added.", href: "/tasks", link: "See tasks" } } : made;
  }
  if (card.kind === "switch") {
    const changed = await apiRequest(`/api/rules/${encodeURIComponent(card.ruleId)}`, { method: "PATCH", body: { enabled: card.enabled, via: "assistant" } });
    return changed.ok ? { ok: true, outcome: { status: "done", text: card.enabled ? "Switched on." : "Switched off.", href: "/rules", link: "See rules" } } : changed;
  }
  if (card.kind === "rule") {
    const asked = await apiRequest<{ id: string }>("/api/assistant/drafts", { body: { request: card.request } });
    return asked.ok ? { ok: true, outcome: { status: "done", text: "The rule is being written. Look it over before you accept it.", href: `/assistant?draft=${encodeURIComponent(asked.data.id)}`, link: "Open it" } } : asked;
  }
  if (card.kind === "cleanup") {
    const asked = await apiRequest<{ scanId: string }>("/api/cleanup/scans", { body: { criteria: card.criteria, action: card.action } });
    return asked.ok ? { ok: true, outcome: { status: "done", text: "Here is the preview. Nothing changes until you start it there.", href: `/cleanup/new?scan=${encodeURIComponent(asked.data.scanId)}`, link: "Open the preview" } } : asked;
  }
  if (card.kind === "email") {
    const { threadId, inReplyToMessageId, to, cc, subject, body } = card;
    const saved = await apiRequest<{ batchId: string }>("/api/mail/drafts", { body: { composerId: `companion-${crypto.randomUUID()}`, revision: 1, threadId, inReplyToMessageId, to, cc, subject, body } });
    if (!saved.ok) return saved;
    const made = await follow<{ status: string; draftId?: string | null; error?: string | null }>(`/api/mail/drafts/saves/${saved.data.batchId}`, (state) =>
      state.draftId ? { ok: true, outcome: { status: "done", text: "Saved as a draft. Nothing is sent until you send it.", href: `/mail/compose?draft=${encodeURIComponent(state.draftId)}`, link: "Open the draft" } } : state.status === "failed" ? { ok: false, error: state.error ?? "The draft could not be saved." } : null);
    return made ?? { ok: false, error: "Saving takes longer than usual. Look under Drafts before you try again." };
  }
  if (card.kind === "app") {
    const sent = await apiRequest(`/api/tools/calls/${encodeURIComponent(card.callId)}/decide`, { body: { decision: "approve", digest: card.digest } });
    if (!sent.ok) return sent;
    const link = { href: `/tools/calls/${card.callId}`, link: "Details" };
    const made = await follow<{ status: string; result: string | null; error: string | null }>(`/api/tools/calls/${encodeURIComponent(card.callId)}`, ({ status, result, error }) =>
      ["waiting", "approved", "sending"].includes(status) ? null : status === "done" ? { ok: true, outcome: { status: "done", text: card.reads ? `${card.connectionName} answered.` : `Done in ${card.connectionName}.`, ...link, ...(result ? { answer: result.slice(0, 6000) } : {}) } }
        : { ok: true, outcome: { status: "done", text: `It did not work. ${error ?? ""}`.trim(), ...link, ...(result ? { answer: result.slice(0, 2000) } : {}) } }, 60);
    return made ?? { ok: true, outcome: { status: "done", text: "Sent. The answer takes longer than usual.", ...link } };
  }
  if (card.kind === "connect") {
    const started = await apiRequest<{ url?: string; connectionId?: string }>(`/api/apps/${encodeURIComponent(card.slug)}/connect`, { body: {} });
    if (!started.ok) return started;
    return { ok: true, outcome: { status: "done", text: started.data.url ? `Opening the sign-in of ${card.name}.` : `${card.name} is connected.`, href: started.data.url ?? `/apps/${card.slug}`, link: started.data.url ? "Sign in" : "Open it" } };
  }
  return { ok: false, error: "This cannot be done here." };
}

export function CompanionCardView({ card, outcome, runId, onNote }: { card: CompanionCard; outcome?: Outcome; runId?: string; onNote: CardNote }) {
  const router = useRouter();
  const { refreshBadges } = useShell();
  const [busy, setBusy] = useState(false);
  const pressed = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const undo = async (done: Outcome) => {
    setBusy(true);
    const url = `/api/mail/batches/${encodeURIComponent(done.batchId!)}`;
    const asked = await apiRequest(`${url}/undo`);
    const result = asked.ok ? await follow<{ batch: Batch }>(url, ({ batch }) => (batch.status === "undone" ? { ok: true, outcome: { status: "done", text: "Undone." } } : null)) : asked;
    if (result?.ok) onNote({ outcome: { status: "done", text: "Undone." } });
    else setError(result ? result.error : "Undoing takes longer than usual. Look at Recent changes on the Mail screen.");
    setBusy(false);
    router.refresh();
    refreshBadges();
  };

  if (card.kind === "browse" && runId) return <BrowserView id={runId} goal={card.goal} onEnd={(text) => onNote({ result: text })} />;

  async function press() {
    if (pressed.current) return; // two quick presses are one
    pressed.current = true;
    setBusy(true);
    setError(null);
    if (card.kind === "browse") {
      const started = await apiRequest<{ id: string }>("/api/browser/runs", { body: { goal: card.goal } });
      if (started.ok) onNote({ runId: started.data.id });
      else setError(started.error);
    } else {
      const result = await carryOut(card);
      if (result.ok) {
        // What the app said goes back to the assistant too, marked as somebody else's words.
        onNote({ outcome: result.outcome, ...(result.outcome.answer ? { result: `${OUTSIDE} ${fenced(result.outcome.answer)}` } : {}) });
        if (card.kind === "connect" && result.outcome.href?.startsWith("https://")) return void window.location.assign(result.outcome.href);
        if (result.outcome.href && (card.kind === "email" || card.kind === "rule" || card.kind === "cleanup")) router.push(result.outcome.href);
        else router.refresh();
        refreshBadges();
      } else setError(result.error);
    }
    pressed.current = false;
    setBusy(false);
  }

  const decline = () => {
    onNote({ outcome: { status: "dismissed", text: "You said no." } });
    // It was written down to be approved. Said no to, it does not stay waiting.
    if (card.kind === "app") void apiRequest(`/api/tools/calls/${encodeURIComponent(card.callId)}/decide`, { body: { decision: "reject", digest: card.digest } });
  };
  const view = look(card);
  const id = useId();
  return (
    <section className="companion-card" aria-label={view.title} data-settled={outcome ? true : undefined} data-card={id} data-spoken={BY_VOICE.has(card.kind) && !(card.kind === "email" && card.strangers.length > 0) ? "yes" : undefined}>
      <header><Icon name={view.icon} size={16} /><strong>{view.title}</strong></header>
      <div className="companion-card-body">{view.body}</div>
      {outcome?.answer && <div className="companion-card-body"><details><summary>What it answered</summary><pre>{visibleJson(outcome.answer)}</pre></details></div>}
      {error && <p className="companion-error" role="alert">{error}</p>}
      {outcome ? (
        <footer role="status">
          <span>{outcome.text}</span>
          {outcome.batchId && <Button size="sm" variant="ghost" icon="undo" loading={busy} onClick={() => undo(outcome)}>Undo</Button>}
          {outcome.href && <Button size="sm" variant="ghost" onClick={() => router.push(outcome.href!)}>{outcome.link}</Button>}
        </footer>
      ) : (
        <footer>
          <Button size="sm" variant="primary" data-accept loading={busy} onClick={press}>{view.button}</Button>
          <Button size="sm" variant="ghost" data-decline disabled={busy} onClick={decline}>No thanks</Button>
        </footer>
      )}
    </section>
  );
}

function look(card: CompanionCard): { title: string; icon: IconName; button: string; body: ReactNode } {
  switch (card.kind) {
    case "mail": {
      const change = CHANGE[card.action];
      return {
        title: change.title(conversations(card.threads.length), card.label), icon: change.icon, button: change.button,
        body: <ul>{card.threads.map((thread) => <li key={thread.id}><strong>{thread.subject}</strong><span>{thread.from}</span></li>)}</ul>,
      };
    }
    case "app": {
      const values = Object.entries(JSON.parse(card.argumentsText) as Record<string, unknown>);
      return {
        title: `${card.action} · ${card.connectionName}`, icon: card.reads ? "search" : "send", button: card.reads ? `Look it up in ${card.connectionName}` : `Do it in ${card.connectionName}`,
        // Every value, as it goes out. What could not be seen is written as a code.
        body: values.length ? <dl>{values.map(([name, value]) => <div key={name}><dt>{visibleJson(name.replaceAll("_", " "))}</dt><dd>{visibleJson(typeof value === "string" ? value : JSON.stringify(value, null, 1))}</dd></div>)}</dl> : <p className="ui-muted">It takes no values.</p>,
      };
    }
    case "connect":
      return { title: `Connect ${card.name}`, icon: "link", button: `Connect ${card.name}`, body: <div className="app-line"><AppLogo name={card.name} logo={card.logo} size={32} /><span>{card.about}</span></div> };
    case "cleanup":
      return { title: describeCleanupAction(card.action), icon: "archive", button: "Show what it finds", body: <><p>{card.about}</p><p className="ui-muted">You see every email first, and can undo it all afterwards.</p></> };
    case "task":
      return {
        title: "Add a task", icon: "check-circle", button: "Add task",
        body: <><p><strong>{card.title}</strong></p>{card.notes && <p>{card.notes}</p>}<p className="ui-muted">{[card.dueDay ? `Due ${formatDay(card.dueDay)}` : "No date", card.priority !== "normal" ? `${card.priority} priority` : "", card.message ? `About “${card.message.subject}”` : ""].filter(Boolean).join(" · ")}</p></>,
      };
    case "email":
      return {
        title: card.threadId ? "Reply" : "New email", icon: "edit", button: "Open as a draft",
        body: (
          <>
            <p className="ui-muted">To {card.to.join(", ")}{card.cc.length > 0 && `, copy to ${card.cc.join(", ")}`}</p>
            {card.strangers.length > 0 && <p><Badge tone="warn">Not in this conversation: {card.strangers.join(", ")}</Badge></p>}
            {card.subject && <p><strong>{card.subject}</strong></p>}
            <p className="companion-letter">{card.body}</p>
          </>
        ),
      };
    case "rule":
      return { title: "Make a rule", icon: "filter", button: "Write the rule", body: <><p>{card.request}</p><p className="ui-muted">You see the finished rule before it does anything.</p></> };
    case "switch":
      return { title: `Switch ${card.enabled ? "on" : "off"} a rule`, icon: "filter", button: card.enabled ? "Switch on" : "Switch off", body: <p><strong>{card.ruleName}</strong></p> };
    case "browse":
      return { title: "Look on the web", icon: "external", button: "Start", body: <><p>{card.goal}</p><p className="ui-muted">A separate browser opens for this. It gets these words and nothing from your mailbox, and asks before it types or sends anything.</p></> };
  }
}
