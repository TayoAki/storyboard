"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Writing } from "@/components/compose/InlineComposer";
import { Alert, apiRequest, Badge, Button, DropdownMenu, type MenuItem, IconButton, LinkButton, SearchInput, SidebarSection, SplitPanes, useDisclosure, useMedia, useShell, useToast } from "@/components/ui";
import { FolderPane } from "./FolderPane";
import { LabelDialog } from "./LabelDialog";
import { applyToRow, threadState } from "./list-state";
import { Reader, replyTarget, replyWriting } from "./Reader";
import { RecentChanges } from "./RecentChanges";
import { useMailRights } from "./Rights";
import { SampleMailButton, useSampleFill } from "./SampleMailButton";
import { useMailPrefs } from "./MailPrefs";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { SnoozeDialog } from "./SnoozeDialog";
import { TabBar, type InboxTab } from "./TabBar";
import { ThreadListPane } from "./ThreadListPane";
import type { Density } from "./ThreadRowView";
import { COMPOSE, filtersFromParams, filtersKey, listTitle, mailHref, senderNames, type MailAction, type MailFilters, type ThreadData, type ThreadRow } from "./types";
import { useMailActions } from "./useMailActions";
import { useMailKeys } from "./useMailKeys";
import { usePaneHeight } from "./usePaneHeight";
import { useAutoRead, useThread } from "./useThread";
import { useThreadList, type InitialList } from "./useThreadList";
import "./mail.css";

type Props = { /** The id of the mailbox on screen. */ mailbox: string; initial: InitialList; labels: string[]; tabs: InboxTab[]; sandbox: boolean };
type Target = Pick<ThreadRow, "threadId"> & Partial<ThreadRow>;

const PROBE: ThreadRow = { threadId: "", participants: [], subject: "", snippet: "", latestAt: "", messageCount: 1, unread: false, starred: true, labels: [], hasDraft: false, acted: null };

/** The mail screen: views, list, reader, actions, search, shortcuts and fresh mail, with everything that matters kept in the address. */
export function MailClient({ mailbox, initial, labels: initialLabels, tabs, sandbox }: Props) {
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

  const listBox = useRef<HTMLDivElement>(null);
  const readerBox = useRef<HTMLDivElement>(null);
  const isScrolled = useCallback(() => (listBox.current?.querySelector(".ui-vlist")?.scrollTop ?? 0) > 4, []);
  const list = useThreadList(filters, initial, { isScrolled, openThread: threadId, mailbox, onOtherMailbox: () => router.refresh() });
  const { rows } = list;
  const openRow = threadId ? (rows.find((row) => row.threadId === threadId) ?? null) : null;
  // The list brings news of the conversations it holds; one opened from a link has to look for itself.
  const thread = useThread(threadId, { poll: openRow === null });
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
      setRecentTick((tick) => tick + 1);
    },
  });

  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(threadId);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [density, setDensity] = useState<Density>("comfortable");
  const [searchText, setSearchText] = useState(filters.q ?? "");
  const [snoozing, setSnoozing] = useState<Target[] | null>(null);
  const [labelTargets, setLabelTargets] = useState<Target[] | null>(null);
  const help = useDisclosure();
  const recent = useDisclosure();
  const anchor = useRef<string | null>(null);
  const { ref: paneRef, height } = usePaneHeight();
  // The folders are in the sidebar when it is there and wide enough for words; otherwise they are a pane of their own.
  const { rail } = useShell();
  const foldersAside = useMedia("(min-width: 900px)", true) && !rail;
  const roomy = useMedia("(min-width: 761px)", true);
  const wide = roomy && !threadId;
  /** The answer being written, and under which conversation: opening another one leaves it (it is in Drafts). */
  const [draft, setDraft] = useState<{ threadId: string; writing: Writing } | null>(null);
  const writing = draft && draft.threadId === threadId ? draft.writing : null;

  const activeIndex = Math.max(0, activeId ? rows.findIndex((row) => row.threadId === activeId) : 0);
  const activeRow = rows[activeIndex] ?? null;
  const selectedRows = useMemo(() => rows.filter((row) => selection.has(row.threadId)), [rows, selection]);

  useEffect(() => {
    const saved = window.localStorage.getItem("mail-density");
    if (saved === "compact" || saved === "comfortable") setDensity(saved);
  }, []);
  useEffect(() => setSearchText(filters.q ?? ""), [filters.q]);
  // New filters: nothing stays selected, and the phone view returns to the list.
  useEffect(() => {
    setSelection(new Set());
    setFoldersOpen(false);
  }, [key]);
  // A new conversation starts at its top.
  useEffect(() => {
    readerBox.current?.closest(".ui-pane")?.scrollTo({ top: 0 });
    if (threadId) setActiveId(threadId);
  }, [threadId]);

  const go = useCallback((next: MailFilters, thread?: string | null) => window.history.pushState(null, "", mailHref(next, thread)), []);
  const openThread = useCallback((row: Target) => {
    setActiveId(row.threadId);
    if (openNow.current !== row.threadId) go(filters, row.threadId);
  }, [filters, go]);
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
      const last = Math.max(...rows.map((row, index) => (ids.has(row.threadId) ? index : -1)));
      const next = rows.slice(last + 1).find((row) => !ids.has(row.threadId)) ?? [...rows].reverse().find((row) => !ids.has(row.threadId));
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
  }, [filters, rows, activeId, threadId, thread, closeThread, openThread, prefs.afterDone, run, snoozed]);

  /** What a shortcut acts on: the selection, else the open conversation, else the highlighted row. */
  const targets = useCallback((): Target[] => {
    if (selectedRows.length > 0) return selectedRows;
    if (threadId) return [openRow ?? { threadId }];
    return activeRow ? [activeRow] : [];
  }, [selectedRows, threadId, openRow, activeRow]);

  const onSelect = useCallback((row: ThreadRow, range: boolean) => {
    setSelection((current) => {
      const next = new Set(current);
      const from = range && anchor.current ? rows.findIndex((entry) => entry.threadId === anchor.current) : -1;
      const to = rows.findIndex((entry) => entry.threadId === row.threadId);
      if (from !== -1 && to !== -1) for (const entry of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(entry.threadId);
      else if (next.has(row.threadId)) next.delete(row.threadId);
      else next.add(row.threadId);
      return next;
    });
    anchor.current = row.threadId;
  }, [rows]);

  const isStarred = (target: Target) => target.starred ?? (thread.data?.thread.threadId === target.threadId ? threadState(thread.data).starred : false);
  const starOf = (chosen: Target[]): MailAction => ({ op: chosen.some((target) => !isStarred(target)) ? "star" : "unstar" });

  const composeFor = async (kind: "reply" | "replyAll" | "forward") => {
    const id = threadId ?? activeRow?.threadId;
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

  useMailKeys({
    move: (by) => {
      const next = rows[Math.min(rows.length - 1, Math.max(0, activeIndex + by))];
      if (next) setActiveId(next.threadId);
    },
    open: () => activeRow && openThread(activeRow),
    archive: () => act({ op: filters.view === "archived" ? "unarchive" : "archive" }, targets()),
    star: () => act(starOf(targets()), targets()),
    read: () => act({ op: "mark_read" }, targets()),
    unread: () => act({ op: "mark_unread" }, targets()),
    label: () => targets().length > 0 && setLabelTargets(targets()),
    snooze: () => targets().length > 0 && setSnoozing(targets()),
    select: () => activeRow && onSelect(activeRow, false),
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
  });

  const labelCurrent = useMemo(() => {
    if (!labelTargets) return [];
    const fromRows = labelTargets.flatMap((target) => target.labels ?? []);
    const fromThread = thread.data && labelTargets.some((target) => target.threadId === thread.data!.thread.threadId) ? threadState(thread.data).labels : [];
    return [...new Set([...fromRows, ...fromThread])].sort();
  }, [labelTargets, thread.data]);

  const pane = threadId ? "reader" : foldersOpen ? "folders" : "list";
  const sampleFill = useSampleFill(() => { void list.refresh("replace"); void loadLabels(); });
  const sample = sandbox && rights.act ? <SampleMailButton sample={sampleFill} /> : null;
  const setRowSize = (value: Density) => {
    setDensity(value);
    window.localStorage.setItem("mail-density", value);
  };
  const toggleUnread = () => go({ ...filters, unread: filters.unread ? undefined : true });
  const reloadList = () => void list.refresh("replace");
  const more: MenuItem[] = [
    { label: density === "compact" ? "Roomy rows" : "Compact rows", icon: "list", onSelect: () => setRowSize(density === "compact" ? "comfortable" : "compact") },
    { label: "Recent changes", icon: "undo", onSelect: recent.onOpen },
    { label: "Keyboard shortcuts", icon: "zap", onSelect: help.onOpen },
    { label: "Help with this screen", icon: "help", onSelect: () => window.location.assign("/help/read-and-sort-mail") },
    ...(sandbox && rights.act ? [{ type: "separator" } as const, { label: "Fill with sample mail", icon: "flask", onSelect: () => void sampleFill.fill() } as const] : []),
  ];
  const tools = (
    <>
      <Button size="sm" variant={filters.unread ? "secondary" : "ghost"} aria-pressed={!!filters.unread} nowrap onClick={toggleUnread}>Unread only</Button>
      <IconButton size="sm" icon="refresh" label="Check for new mail" onClick={reloadList} />
      <DropdownMenu label="List options" placement="bottom-end" trigger={<IconButton size="sm" icon="more" label="List options" />} items={more} />
    </>
  );
  const folders = <FolderPane filters={filters} labels={labels} inSidebar={foldersAside} onGo={(next) => { setFoldersOpen(false); go(next); }} />;
  const step = (by: 1 | -1) => {
    const at = rows.findIndex((row) => row.threadId === threadId);
    const next = at === -1 ? undefined : rows[at + by];
    return next && (() => openThread(next));
  };

  return (
    <>
      {foldersAside && <SidebarSection>{folders}</SidebarSection>}
      <header className="mail-head" data-open={threadId ? true : undefined}>
        <h1>{listTitle(filters)}</h1>
        {sandbox && <Badge title="Nothing here reaches a real person.">Sandbox</Badge>}
        <SearchInput id="mail-search" aria-label="Search mail" value={searchText} onChange={setSearchText} onSearch={(text) => go({ ...filters, q: text.trim() || undefined })} placeholder={`Search ${filters.label ?? listTitle(filters).toLowerCase()} and press Enter`} />
        {rights.act && <LinkButton variant="primary" icon="edit" href={COMPOSE.fresh(returnTo)}>Write</LinkButton>}
      </header>
      {!sandbox && (
        <Alert tone="warn" title="Reading a real mailbox is new" style={{ margin: "var(--s-3) var(--s-4)" }}>
          This screen has only been tried on the sandbox mailbox so far. The unread count in the sidebar works for the sandbox mailbox only.
        </Alert>
      )}

      <TabBar tabs={tabs} filters={filters} onGo={go} />
      <div ref={paneRef}>
        <SplitPanes
          label="Mail"
          storageKey="mail"
          className="mail-panes"
          height={height}
          active={pane}
          onActiveChange={(id) => {
            if (id === "folders") setFoldersOpen(true);
            else if (id === "list") {
              setFoldersOpen(false);
              closeThread();
            }
          }}
          panes={[
            ...(foldersAside ? [] : [{ id: "folders", title: "Folders", size: 200, minSize: 140, maxSize: 300, content: folders }]),
            {
              id: "list", title: listTitle(filters), ...(threadId ? { size: 360, minSize: 280, maxSize: 760 } : {}),
              content: (
                <ThreadListPane
                  list={list} filters={filters} density={density} wide={wide} tools={tools} selection={selection} selectedRows={selectedRows} onSelect={onSelect}
                  onSelectAll={(all) => setSelection(all ? new Set(rows.map((row) => row.threadId)) : new Set())}
                  activeIndex={activeIndex} onActiveChange={(index) => rows[index] && setActiveId(rows[index]!.threadId)}
                  onOpen={openThread} onStar={(row) => act({ op: row.starred ? "unstar" : "star" }, [row])}
                  onAct={(row, action) => act(action, [row])} onSnoozeRow={(row) => setSnoozing([row])}
                  onBulk={(action) => act(action, selectedRows)}
                  onLabel={() => setLabelTargets(selectedRows)} onSnooze={() => setSnoozing(selectedRows)}
                  onClearFilters={() => go({ view: filters.view, label: filters.label })}
                  progress={actions.progress} boxRef={listBox} emptyAction={filters.view === "inbox" && !filters.label ? sample : undefined}
                />
              ),
            },
            ...(threadId ? [{
              id: "reader", title: "Conversation",
              content: (
                <div ref={readerBox} style={{ height: "100%" }}>
                  <Reader
                    threadId={threadId} data={thread.data} loading={thread.loading} error={thread.error} onRetry={() => thread.reload(false)} onClose={closeThread}
                    onAction={(action) => threadId && act(action, [openRow ?? { threadId }])} onLabel={() => threadId && setLabelTargets([openRow ?? { threadId }])} onSnooze={() => threadId && setSnoozing([openRow ?? { threadId, subject: thread.data?.thread.subject }])} onNavigate={(href) => router.push(href)} returnTo={returnTo}
                    onPrevious={step(-1)} onNext={step(1)}
                    writing={writing} onWrite={(next) => setDraft({ threadId, writing: next })} onWritten={() => { setDraft(null); thread.reload(); void list.refresh("merge"); }}
                  />
                </div>
              ),
            }] : []),
          ]}
        />
      </div>

      <LabelDialog open={labelTargets !== null} onClose={() => setLabelTargets(null)} count={labelTargets?.length ?? 0} labels={labels} current={labelCurrent} onApply={(action) => labelTargets && act(action, labelTargets)} />
      <SnoozeDialog open={snoozing !== null} onClose={() => setSnoozing(null)} targets={(snoozing ?? []).map(({ threadId: id, subject, participants }) => ({ threadId: id, subject, who: participants ? senderNames(participants) : undefined }))} onDone={(batchId) => snoozing && batchId && act({ op: "archive" }, snoozing, batchId)} />
      <ShortcutsDialog open={help.open} onClose={help.onClose} />
      <RecentChanges refreshKey={recentTick} open={recent.open} onClose={recent.onClose} onUndo={actions.undoBatch} subjectOf={(id) => rows.find((row) => row.threadId === id)?.subject ?? null} />
    </>
  );
}
