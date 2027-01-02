"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Writing } from "@/components/compose/InlineComposer";
import { apiRequest, DropdownMenu, type MenuItem, IconButton, SearchInput, SplitPanes, useDisclosure, useMedia, useToast } from "@/components/ui";
import { LabelDialog } from "./LabelDialog";
import { applyToRow, threadState } from "./list-state";
import { refreshOverview } from "./mail-overview";
import { MailTour } from "./MailTour";
import { Reader, replyWriting } from "./Reader";
import { receivedFrom, snoozedUntil } from "./voice-words";
import { RecentChanges } from "./RecentChanges";
import { useMailRights } from "./Rights";
import { SampleMailButton, useSampleFill } from "./SampleMailButton";
import { useMailPrefs } from "./MailPrefs";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { SnoozeDialog } from "./SnoozeDialog";
import { currentTab, inboxTabs, TabBar, type InboxTab } from "./TabBar";
import { ThreadListPane } from "./ThreadListPane";
import type { Density } from "./ThreadRowView";
import { COMPOSE, filtersFromParams, filtersKey, listTitle, mailHref, senderNames, type MailAction, type MailFilters, type ThreadData, type ThreadRow } from "./types";
import { useMailActions } from "./useMailActions";
import { useMailKeys, type MailKeyHandlers } from "./useMailKeys";
import { useMailVoice } from "./useMailVoice";
import { usePaneHeight } from "./usePaneHeight";
import { isQuietRow } from "./quiet-row";
import { useQuietRow } from "./useQuietRow";
import { useAutoRead, useThread } from "./useThread";
import { replyTarget, useThreadExtras } from "./useThreadExtras";
import { useThreadList, type InitialList } from "./useThreadList";
import "./mail.css";

type Props = { /** The id of the mailbox on screen. */ mailbox: string; initial: InitialList; labels: string[]; tabs: InboxTab[]; /** Of senders. */ categories: InboxTab[]; sandbox: boolean };
type Target = Pick<ThreadRow, "threadId"> & Partial<ThreadRow>;

const PROBE: ThreadRow = { threadId: "", participants: [], subject: "", snippet: "", latestAt: "", messageCount: 1, unread: false, starred: true, labels: [], hasDraft: false, acted: null };

/** The mail screen: views, list, reader, actions, search, shortcuts and fresh mail, with everything that matters kept in the address. */
export function MailClient({ mailbox, initial, labels: initialLabels, tabs, categories, sandbox }: Props) {
  const prefs = useMailPrefs();
  const rights = useMailRights();
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const parsed = filtersFromParams(params);
  const key = filtersKey(parsed);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filters = useMemo(() => parsed, [key]);
  const threadId = params.get("thread");
  const title = listTitle(filters, categories);

  const listBox = useRef<HTMLDivElement>(null);
  const readerBox = useRef<HTMLDivElement>(null);
  const isScrolled = useCallback(() => (listBox.current?.querySelector(".ui-vlist")?.scrollTop ?? 0) > 4, []);
  const list = useThreadList(filters, initial, { isScrolled, openThread: threadId, mailbox, onOtherMailbox: () => router.refresh() });
  const quiet = useQuietRow(list, filters);
  const { rows, conversations } = quiet;
  const openRow = threadId ? (list.rows.find((row) => row.threadId === threadId) ?? null) : null;
  // The list brings news of the conversations it holds; one opened from a link has to look for itself.
  const thread = useThread(threadId, { poll: openRow === null, trashed: filters.view === "trash" });
  const returnTo = mailHref(filters, threadId);
  const [labels, setLabels] = useState(initialLabels);
  const [recentTick, setRecentTick] = useState(0);
  const loadLabels = useCallback(async () => {
    const result = await apiRequest<{ labels: { name: string }[] }>("/api/mail/labels", { method: "GET" });
    if (result.ok) setLabels(result.data.labels.map((label) => label.name));
  }, []);
  const openNow = useRef(threadId);
  openNow.current = threadId;
  const actions = useMailActions(list, {
    onSettled: (ids, quiet) => {
      if (!quiet && openNow.current && ids.includes(openNow.current)) thread.reload();
      if (!quiet) void loadLabels();
      refreshOverview();
      setRecentTick((tick) => tick + 1);
    },
  });

  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(threadId);
  const [density, setDensity] = useState<Density>("comfortable");
  const [searchText, setSearchText] = useState(filters.q ?? "");
  const [snoozing, setSnoozing] = useState<Target[] | null>(null);
  const [labelTargets, setLabelTargets] = useState<Target[] | null>(null);
  const help = useDisclosure();
  const recent = useDisclosure();
  const anchor = useRef<string | null>(null);
  const { ref: paneRef, height } = usePaneHeight();
  const roomy = useMedia("(min-width: 761px)", true);
  /** An open email fills the screen, or sits beside the list when the person asked for that and there is room. */
  const [splitWanted, setSplitWanted] = useState(false);
  const split = splitWanted && roomy && !!threadId;
  const wide = roomy && !split;
  const extras = useThreadExtras(thread.data);
  /** The answer being written, and under which conversation: opening another one leaves it (it is in Drafts). */
  const [draft, setDraft] = useState<{ threadId: string; writing: Writing } | null>(null);
  const writing = draft && draft.threadId === threadId ? draft.writing : null;

  const activeIndex = Math.max(0, activeId ? rows.findIndex((row) => row.threadId === activeId) : 0);
  const activeRow = rows[activeIndex] ?? null;
  const selectedRows = useMemo(() => conversations.filter((row) => selection.has(row.threadId)), [conversations, selection]);

  useEffect(() => {
    const saved = window.localStorage.getItem("mail-density");
    if (saved === "compact" || saved === "comfortable") setDensity(saved);
    setSplitWanted(window.localStorage.getItem("mail-layout") === "split");
  }, []);
  useEffect(() => setSearchText(filters.q ?? ""), [filters.q]);
  // New filters: nothing stays selected, and the phone view returns to the list.
  useEffect(() => {
    setSelection(new Set());
  }, [key]);
  // A new conversation starts at its top.
  useEffect(() => {
    readerBox.current?.closest(".ui-pane, .mail-stage-reader")?.scrollTo({ top: 0 });
    if (threadId) setActiveId(threadId);
  }, [threadId]);

  const go = useCallback((next: MailFilters, thread?: string | null) => window.history.pushState(null, "", mailHref(next, thread)), []);
  const openQuiet = quiet.toggle;
  const openThread = useCallback((row: Target) => {
    setActiveId(row.threadId);
    if (isQuietRow(row)) return openQuiet();
    if (openNow.current !== row.threadId) go(filters, row.threadId);
  }, [filters, go, openQuiet]);
  const closeThread = useCallback(() => {
    if (openNow.current) go(filters, null);
  }, [filters, go]);

  const { run, snoozed } = actions;
  useAutoRead(threadId, prefs.markRead === "opened" ? thread.data : null, () => threadId && void run({ op: "mark_read" }, [openRow ?? { threadId }], { quiet: true }));

  // The open conversation got new mail (its row changed): bring the reader up to date without moving it.
  const rowMark = openRow ? `${openRow.latestAt}|${openRow.messageCount}|${openRow.hasDraft}` : null;
  const seenMark = useRef<{ id: string | null; mark: string | null }>({ id: threadId, mark: rowMark });
  const reloadThread = thread.reload;
  useEffect(() => {
    const before = seenMark.current;
    seenMark.current = { id: threadId, mark: rowMark };
    if (before.id === threadId && before.mark !== null && rowMark !== null && before.mark !== rowMark) reloadThread();
  }, [threadId, rowMark, reloadThread]);

  /** Make a change to some conversations: show it at once, keep the highlight sensible, then let the worker do it. */
  const act = useCallback((action: MailAction, targets: Target[], snoozeBatch?: string) => {
    if (targets.length === 0) return;
    let following: ThreadRow | undefined;
    const ids = new Set(targets.map((target) => target.threadId));
    const leaves = applyToRow(PROBE, action, filters) === null;
    if (leaves) {
      const last = Math.max(...conversations.map((row, index) => (ids.has(row.threadId) ? index : -1)));
      // Not on screen: they were in the closed row for newsletters and notices.
      const next = last === -1 ? undefined : conversations.slice(last + 1).find((row) => !ids.has(row.threadId)) ?? [...conversations].reverse().find((row) => !ids.has(row.threadId));
      following = next;
      if (activeId && ids.has(activeId)) setActiveId(next?.threadId ?? null);
      setSelection((current) => new Set([...current].filter((id) => !ids.has(id))));
    }
    if (threadId && ids.has(threadId)) {
      thread.patch(action);
      if (leaves && following && prefs.afterDone === "next") openThread(following);
      else if (leaves || action.op === "mark_unread") closeThread();
    }
    void (snoozeBatch ? snoozed(snoozeBatch, targets) : run(action, targets));
  }, [filters, conversations, activeId, threadId, thread, closeThread, openThread, prefs.afterDone, run, snoozed]);

  /** What a shortcut acts on: the selection, else the open conversation, else the highlighted row. */
  const targets = useCallback((): Target[] => {
    if (selectedRows.length > 0) return selectedRows;
    if (threadId) return [openRow ?? { threadId }];
    return isQuietRow(activeRow) ? quiet.members : activeRow ? [activeRow] : [];
  }, [selectedRows, threadId, openRow, activeRow, quiet.members]);

  const onSelect = useCallback((row: ThreadRow, range: boolean) => {
    setSelection((current) => {
      const next = new Set(current);
      const from = range && anchor.current ? conversations.findIndex((entry) => entry.threadId === anchor.current) : -1;
      const to = conversations.findIndex((entry) => entry.threadId === row.threadId);
      if (from !== -1 && to !== -1) for (const entry of conversations.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(entry.threadId);
      else if (next.has(row.threadId)) next.delete(row.threadId);
      else next.add(row.threadId);
      return next;
    });
    anchor.current = row.threadId;
  }, [conversations]);

  const isStarred = (target: Target) => target.starred ?? (thread.data?.thread.threadId === target.threadId ? threadState(thread.data).starred : false);
  const starOf = (chosen: Target[]): MailAction => ({ op: chosen.some((target) => !isStarred(target)) ? "star" : "unstar" });

  const composeFor = async (kind: "reply" | "replyAll" | "forward") => {
    const id = threadId ?? (isQuietRow(activeRow) ? undefined : activeRow?.threadId);
    if (!id) return;
    let data = thread.data?.thread.threadId === id ? thread.data : null;
    if (!data) {
      const result = await apiRequest<ThreadData>(`/api/mail/threads/${encodeURIComponent(id)}`, { method: "GET" });
      if (!result.ok) return void toast.error("Could not open that conversation", result.error);
      data = result.data;
    }
    const target = replyTarget(data.thread.messages);
    const next = kind === "reply" ? replyWriting(data) : target && { kind, id: target.id };
    if (!next) return void toast.error("Nothing to reply to", "This conversation only has an unsent draft.");
    openThread(activeRow?.threadId === id ? activeRow : { threadId: id });
    setDraft({ threadId: id, writing: next });
  };

  const entries = inboxTabs(tabs, filters);
  const setLayout = (next: boolean) => {
    setSplitWanted(next);
    window.localStorage.setItem("mail-layout", next ? "split" : "list");
  };
  const step = (by: 1 | -1) => {
    const at = conversations.findIndex((row) => row.threadId === threadId);
    const next = at === -1 ? undefined : conversations[at + by];
    return next && (() => openThread(next));
  };
  const keys: MailKeyHandlers = {
    move: (by) => {
      const next = rows[Math.min(rows.length - 1, Math.max(0, activeIndex + by))];
      if (threadId) return step(by)?.();
      if (next) setActiveId(next.threadId);
    },
    extend: (by) => {
      const next = rows[Math.min(rows.length - 1, Math.max(0, activeIndex + by))];
      if (!activeRow || !next || threadId) return;
      setSelection((current) => new Set([...current, ...[activeRow, next].filter((row) => !isQuietRow(row)).map((row) => row.threadId)]));
      setActiveId(next.threadId);
    },
    selectAll: () => !threadId && setSelection(new Set(conversations.map((row) => row.threadId))),
    tab: threadId || entries.length === 0 ? undefined : (by) => {
      const at = entries.findIndex((entry) => entry.key === currentTab(filters));
      go(entries[(at + by + entries.length) % entries.length]!.target);
    },
    layout: () => setLayout(!splitWanted),
    undo: () => void actions.undoLast(),
    block: extras.sender ? extras.block : undefined,
    comment: threadId ? extras.comment : undefined, translate: threadId ? extras.translate : undefined, copy: threadId ? () => void extras.copy() : undefined,
    open: () => activeRow && openThread(activeRow),
    archive: () => filters.view !== "trash" && act({ op: filters.view === "archived" ? "unarchive" : "archive" }, targets()),
    delete: () => filters.view !== "drafts" && act({ op: filters.view === "trash" ? "untrash" : "trash" }, targets()),
    star: () => act(starOf(targets()), targets()),
    read: () => act({ op: "mark_read" }, targets()),
    unread: () => act({ op: "mark_unread" }, targets()),
    label: () => targets().length > 0 && setLabelTargets(targets()),
    snooze: () => filters.view !== "trash" && targets().length > 0 && setSnoozing(targets()),
    select: () => activeRow && (isQuietRow(activeRow) ? openQuiet() : onSelect(activeRow, false)),
    search: () => document.getElementById("mail-search")?.focus(),
    reply: () => void composeFor("reply"),
    replyAll: () => void composeFor("replyAll"),
    forward: () => void composeFor("forward"),
    compose: () => router.push(COMPOSE.fresh(returnTo)),
    help: help.onOpen,
    back: () => {
      if (writing || document.querySelector('[role="menu"]')) return;
      if (threadId) closeThread();
      else if (selection.size > 0) setSelection(new Set());
      else if (filters.q) go({ ...filters, q: undefined });
    },
  };
  useMailKeys(keys);
  const spoken = () => (threadId ? (openRow ?? (thread.data?.thread.threadId === threadId ? { threadId, subject: thread.data.thread.subject, participants: receivedFrom(thread.data) } : { threadId })) : isQuietRow(activeRow) ? null : activeRow) as Target | null;
  useMailVoice(keys, {
    about: () => { const row = spoken(); return row && { threadId: row.threadId, subject: row.subject, people: (row.participants ?? []).map((person) => person.name ?? person.email) }; },
    change: (action) => { const chosen = targets(); if (chosen.length > 0) act(action, chosen); return chosen.length || null; },
    snooze: async (until) => {
      const chosen = targets();
      const made = await actions.snoozeUntil(chosen, until);
      if (made) act({ op: "archive" }, chosen, made.batchId);
      return made ? snoozedUntil(until) : "";
    },
    answer: () => void composeFor("reply"),
    own: { next: () => { keys.move(1); if (rows.length <= 1 || activeIndex === rows.length - 1) return "That was the last one here."; } },
  });

  const labelCurrent = useMemo(() => {
    if (!labelTargets) return [];
    const fromRows = labelTargets.flatMap((target) => target.labels ?? []);
    const fromThread = thread.data && labelTargets.some((target) => target.threadId === thread.data!.thread.threadId) ? threadState(thread.data).labels : [];
    return [...new Set([...fromRows, ...fromThread])].sort();
  }, [labelTargets, thread.data]);

  const sampleFill = useSampleFill(() => { void list.refresh("replace"); void loadLabels(); });
  const sample = sandbox && rights.act ? <SampleMailButton sample={sampleFill} /> : null;
  const setRowSize = (value: Density) => {
    setDensity(value);
    window.localStorage.setItem("mail-density", value);
  };
  const reloadList = () => {
    void list.refresh("replace");
    refreshOverview();
  };
  const display: MenuItem[] = [
    { type: "label", label: "Open an email" },
    { label: "Over the list", checked: !splitWanted, onSelect: () => setLayout(false) },
    { label: "Beside the list", checked: splitWanted, onSelect: () => setLayout(true) },
    { type: "separator" },
    { label: "Compact rows", checked: density === "compact", onSelect: () => setRowSize(density === "compact" ? "comfortable" : "compact") },
    ...(quiet.here ? [{ label: "Newsletters in one row", checked: quiet.on, onSelect: () => void quiet.setOn(!quiet.on) }] : []),
    { label: "Unread only", checked: !!filters.unread, onSelect: () => go({ ...filters, unread: filters.unread ? undefined : true, tab: undefined }) },
    { type: "separator" },
    { label: "Check for new mail", icon: "refresh", onSelect: reloadList },
    { label: "Recent changes", icon: "undo", onSelect: recent.onOpen },
    { label: "Keyboard shortcuts", icon: "zap", onSelect: help.onOpen },
    { label: "Help with this screen", icon: "help", onSelect: () => window.location.assign("/help/read-and-sort-mail") },
    ...(sandbox && rights.act ? [{ type: "separator" } as const, { label: "Fill with sample mail", icon: "flask", onSelect: () => void sampleFill.fill() } as const] : []),
  ];
  const written = () => { setDraft(null); thread.reload(); void list.refresh("merge"); };
  /** "Send and archive": the worker archives it once the email has gone, so here it only leaves the screen. */
  const archivedBySend = (id: string) => {
    setDraft(null);
    list.applyNow([id], { op: "archive" });
    closeThread();
    setTimeout(() => { list.settle([id], { op: "archive" }); void list.refresh("merge"); }, 4000);
  };

  const reader = threadId && (
    <div ref={readerBox} style={{ height: "100%" }}>
      <Reader
        threadId={threadId} split={split} data={thread.data} loading={thread.loading} error={thread.error} onRetry={() => thread.reload(false)} onClose={closeThread}
        onAction={(action) => act(action, [openRow ?? { threadId }])} onLabel={() => setLabelTargets([openRow ?? { threadId }])} onSnooze={() => setSnoozing([openRow ?? { threadId, subject: thread.data?.thread.subject }])} onNavigate={(href) => router.push(href)} returnTo={returnTo}
        onPrevious={step(-1)} onNext={step(1)}
        writing={writing} onWrite={(next) => setDraft({ threadId, writing: next })} onWritten={(sentAndDone) => (sentAndDone ? archivedBySend(threadId) : written())}
      />
    </div>
  );
  const over = !!threadId && !split;

  return (
    <>
      <div className="mail-stage">
        <div className="mail-stage-list" inert={over} data-under={over || undefined}>
          <h1 className="ui-sr-only">{title}</h1>
          <header className="mail-head">
            <SearchInput id="mail-search" aria-label="Search mail" value={searchText} onChange={setSearchText} onSearch={(text) => go({ ...filters, q: text.trim() || undefined })} placeholder={filters.view === "inbox" && !filters.label && !filters.category ? "Search mail" : `Search ${filters.label || filters.category ? title : title.toLowerCase()}`} />
            <DropdownMenu label="View options" placement="bottom-end" trigger={<IconButton icon="sliders" label="View options" />} items={display} />
          </header>
          <TabBar tabs={tabs} filters={filters} onGo={go} />
          <div ref={paneRef}>
            <SplitPanes
              label="Mail" storageKey="mail" className="mail-panes" height={height} active="list"
              panes={[
                {
                  id: "list", title, ...(split ? { size: 380, minSize: 280, maxSize: 760 } : {}),
                  content: (
                    <ThreadListPane
                      list={list} quiet={quiet} onQuiet={(action) => act(action, quiet.members)} filters={filters} title={title} density={density} wide={wide} selection={selection} selectedRows={selectedRows} onSelect={onSelect}
                      onSelectAll={(all) => setSelection(all ? new Set(conversations.map((row) => row.threadId)) : new Set())}
                      activeIndex={activeIndex} onActiveChange={(index) => rows[index] && setActiveId(rows[index]!.threadId)}
                      onOpen={openThread} onStar={(row) => act({ op: row.starred ? "unstar" : "star" }, [row])}
                      onAct={(row, action) => act(action, [row])} onSnoozeRow={(row) => setSnoozing([row])}
                      onBulk={(action) => act(action, selectedRows)}
                      onLabel={() => setLabelTargets(selectedRows)} onSnooze={() => setSnoozing(selectedRows)}
                      onClearFilters={() => go({ view: filters.view, label: filters.label, category: filters.category })}
                      progress={actions.progress} boxRef={listBox} emptyAction={filters.view === "inbox" && !filters.label && !filters.category ? sample : undefined}
                    />
                  ),
                },
                ...(split ? [{ id: "reader", title: "Email", content: reader }] : []),
              ]}
            />
          </div>
        </div>
        {over && <div className="mail-stage-reader">{reader}</div>}
      </div>
      {!threadId && <MailTour split={splitWanted} onLayout={setLayout} hasTabs={tabs.length > 0} />}

      <LabelDialog open={labelTargets !== null} onClose={() => setLabelTargets(null)} count={labelTargets?.length ?? 0} labels={labels} current={labelCurrent} onApply={(action) => labelTargets && act(action, labelTargets)} />
      <SnoozeDialog open={snoozing !== null} onClose={() => setSnoozing(null)} targets={(snoozing ?? []).map(({ threadId: id, subject, participants }) => ({ threadId: id, subject, who: participants ? senderNames(participants) : undefined }))} onDone={(batchId) => snoozing && batchId && act({ op: "archive" }, snoozing, batchId)} />
      <ShortcutsDialog open={help.open} onClose={help.onClose} />
      <RecentChanges refreshKey={recentTick} open={recent.open} onClose={recent.onClose} onUndo={actions.undoBatch} subjectOf={(id) => list.rows.find((row) => row.threadId === id)?.subject ?? null} />
    </>
  );
}
