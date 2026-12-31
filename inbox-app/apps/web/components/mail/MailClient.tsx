"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, apiRequest, Button, DropdownMenu, type MenuItem, Grow, IconButton, LinkButton, PageHeader, Row, SearchInput, SegmentedControl, SplitPanes, Switch, Tooltip, useDisclosure, useToast } from "@/components/ui";
import { FolderPane } from "./FolderPane";
import { LabelDialog } from "./LabelDialog";
import { applyToRow, threadState } from "./list-state";
import { Reader, replyTarget } from "./Reader";
import { RecentChanges } from "./RecentChanges";
import { SampleMailButton, useSampleFill } from "./SampleMailButton";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { ThreadListPane } from "./ThreadListPane";
import type { Density } from "./ThreadRowView";
import { COMPOSE, filtersFromParams, filtersKey, listTitle, mailHref, type MailAction, type MailFilters, type ThreadData, type ThreadRow } from "./types";
import { useMailActions } from "./useMailActions";
import { useMailKeys } from "./useMailKeys";
import { usePaneHeight } from "./usePaneHeight";
import { useThread } from "./useThread";
import { useThreadList, type InitialList } from "./useThreadList";
import "./mail.css";

type Props = { initial: InitialList; labels: string[]; sandbox: boolean };
type Target = Pick<ThreadRow, "threadId"> & Partial<ThreadRow>;

const PROBE: ThreadRow = { threadId: "", participants: [], subject: "", snippet: "", latestAt: "", messageCount: 1, unread: false, starred: true, labels: [], hasDraft: false, acted: null };

/** The mail screen: views, list, reader, actions, search, shortcuts and fresh mail, with everything that matters kept in the address. */
export function MailClient({ initial, labels: initialLabels, sandbox }: Props) {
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
  const list = useThreadList(filters, initial, { isScrolled, openThread: threadId });
  const thread = useThread(threadId);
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
  const [labelTargets, setLabelTargets] = useState<Target[] | null>(null);
  const help = useDisclosure();
  const recent = useDisclosure();
  const anchor = useRef<string | null>(null);
  const { ref: paneRef, height, pull } = usePaneHeight();

  const { rows } = list;
  const activeIndex = Math.max(0, activeId ? rows.findIndex((row) => row.threadId === activeId) : 0);
  const activeRow = rows[activeIndex] ?? null;
  const openRow = threadId ? (rows.find((row) => row.threadId === threadId) ?? null) : null;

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

  // Opening a conversation marks it read: once per conversation, and again only when a new message has arrived in it.
  const autoRead = useRef<string | null>(null);
  const run = actions.run;
  useEffect(() => {
    if (!thread.data || !threadId) return;
    const messages = thread.data.thread.messages;
    const mark = `${threadId}:${messages[messages.length - 1]?.id ?? ""}`;
    if (autoRead.current === mark) return;
    autoRead.current = mark;
    if (threadState(thread.data).unread) void run({ op: "mark_read" }, [openRow ?? { threadId }], { quiet: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.data, threadId, run]);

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
  const act = useCallback((action: MailAction, targets: Target[]) => {
    if (targets.length === 0) return;
    const ids = new Set(targets.map((target) => target.threadId));
    const leaves = applyToRow(PROBE, action, filters) === null;
    if (leaves) {
      const last = Math.max(...rows.map((row, index) => (ids.has(row.threadId) ? index : -1)));
      const next = rows.slice(last + 1).find((row) => !ids.has(row.threadId)) ?? [...rows].reverse().find((row) => !ids.has(row.threadId));
      if (activeId && ids.has(activeId)) setActiveId(next?.threadId ?? null);
      setSelection((current) => new Set([...current].filter((id) => !ids.has(id))));
    }
    if (threadId && ids.has(threadId)) {
      thread.patch(action);
      if (leaves || action.op === "mark_unread") closeThread();
    }
    void run(action, targets);
  }, [filters, rows, activeId, threadId, thread, closeThread, run]);

  /** What a shortcut acts on: the selection, else the open conversation, else the highlighted row. */
  const targets = useCallback((): Target[] => {
    if (selection.size > 0) return rows.filter((row) => selection.has(row.threadId));
    if (threadId) return [openRow ?? { threadId }];
    return activeRow ? [activeRow] : [];
  }, [selection, rows, threadId, openRow, activeRow]);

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
    let messages = thread.data?.thread.threadId === id ? thread.data.thread.messages : null;
    if (!messages) {
      const result = await apiRequest<ThreadData>(`/api/mail/threads/${encodeURIComponent(id)}`, { method: "GET" });
      if (!result.ok) return void toast.error("Could not open that conversation", result.error);
      messages = result.data.thread.messages;
    }
    const target = replyTarget(messages);
    if (!target) return void toast.error("Nothing to reply to", "This conversation only has an unsent draft.");
    router.push(COMPOSE[kind](target.id));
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
    select: () => activeRow && onSelect(activeRow, false),
    search: () => document.getElementById("mail-search")?.focus(),
    reply: () => void composeFor("reply"),
    replyAll: () => void composeFor("replyAll"),
    forward: () => void composeFor("forward"),
    compose: () => router.push(COMPOSE.fresh()),
    help: help.onOpen,
    back: () => {
      if (document.querySelector('[role="menu"]')) return;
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
  const sample = sandbox ? <SampleMailButton sample={sampleFill} /> : null;
  const description = filters.q ? `Search results for “${filters.q}”${filters.unread ? ", unread only" : ""}.` : sandbox ? "Sandbox mailbox: nothing here reaches a real person." : undefined;
  const setRowSize = (value: Density) => {
    setDensity(value);
    window.localStorage.setItem("mail-density", value);
  };
  const toggleUnread = () => go({ ...filters, unread: filters.unread ? undefined : true });
  const reloadList = () => void list.refresh("replace");
  const more: MenuItem[] = [
    { label: "Unread only", checked: !!filters.unread, onSelect: toggleUnread },
    { label: density === "compact" ? "Roomy rows" : "Compact rows", icon: "list", onSelect: () => setRowSize(density === "compact" ? "comfortable" : "compact") },
    { type: "separator" },
    { label: "Recent changes", icon: "undo", onSelect: recent.onOpen },
    { label: "Check for new mail", icon: "refresh", onSelect: reloadList },
    { label: "Keyboard shortcuts", icon: "help", onSelect: help.onOpen },
    ...(sandbox ? [{ type: "separator" } as const, { label: "Fill with sample mail", icon: "flask", onSelect: () => void sampleFill.fill() } as const] : []),
  ];

  return (
    <>
      <PageHeader className="mail-head" title={listTitle(filters)} eyebrow={filters.label ? "Label" : "Mail"} description={description} actions={<><span className="mail-wide">{sample}</span><LinkButton variant="primary" icon="edit" href={COMPOSE.fresh()}>Write</LinkButton></>} />
      {!sandbox && (
        <Alert tone="warn" title="Reading a real mailbox is new" style={{ marginBottom: "var(--s-3)" }}>
          This screen has only been tried on the sandbox mailbox so far. The unread count in the sidebar works for the sandbox mailbox only.
        </Alert>
      )}
      <Row gap={3} nowrap style={{ marginBottom: "var(--s-3)" }}>
        <Grow style={{ minWidth: 0 }}>
          <SearchInput id="mail-search" aria-label="Search mail" value={searchText} onChange={setSearchText} onSearch={(text) => go({ ...filters, q: text.trim() || undefined })} placeholder={`Search ${filters.label ?? listTitle(filters).toLowerCase()} and press Enter`} />
        </Grow>
        <span className="mail-wide">
          <Switch label="Unread only" checked={!!filters.unread} onChange={toggleUnread} />
          <SegmentedControl label="Row size" size="sm" value={density} onChange={setRowSize} options={[{ value: "comfortable", label: "Roomy" }, { value: "compact", label: "Compact" }]} />
          <Row gap={1} nowrap>
            <Button size="sm" icon="undo" nowrap onClick={recent.onOpen}>Recent changes</Button>
            <Tooltip content="Check for new mail" decorative><IconButton icon="refresh" label="Check for new mail" onClick={reloadList} /></Tooltip>
            <Tooltip content="Keyboard shortcuts" decorative><IconButton icon="help" label="Keyboard shortcuts" onClick={help.onOpen} /></Tooltip>
          </Row>
        </span>
        <span className="mail-narrow">
          <DropdownMenu label="List options" placement="bottom-end" trigger={<IconButton icon="more" variant="secondary" label={filters.unread ? "List options (showing unread only)" : "List options"} />} items={more} />
        </span>
      </Row>

      <div ref={paneRef} style={{ marginBottom: pull }}>
        <SplitPanes
          label="Mail"
          storageKey="mail-client"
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
            { id: "folders", title: "Folders", size: 176, minSize: 140, maxSize: 300, content: <FolderPane filters={filters} labels={labels} onGo={(next) => { setFoldersOpen(false); go(next); }} /> },
            {
              id: "list", title: listTitle(filters), size: 400, minSize: 280, maxSize: 760,
              content: (
                <ThreadListPane
                  list={list} filters={filters} density={density} selection={selection} onSelect={onSelect}
                  onSelectAll={(all) => setSelection(all ? new Set(rows.map((row) => row.threadId)) : new Set())}
                  activeIndex={activeIndex} onActiveChange={(index) => rows[index] && setActiveId(rows[index]!.threadId)}
                  onOpen={openThread} onStar={(row) => act({ op: row.starred ? "unstar" : "star" }, [row])}
                  onBulk={(action) => act(action, rows.filter((row) => selection.has(row.threadId)))}
                  onLabel={() => setLabelTargets(rows.filter((row) => selection.has(row.threadId)))}
                  onClearFilters={() => go({ view: filters.view, label: filters.label })}
                  progress={actions.progress} boxRef={listBox} emptyAction={filters.view === "inbox" && !filters.label ? sample : undefined}
                />
              ),
            },
            {
              id: "reader", title: "Conversation",
              content: (
                <div ref={readerBox} style={{ minHeight: "100%" }}>
                  <Reader
                    threadId={threadId} data={thread.data} loading={thread.loading} error={thread.error} onRetry={() => thread.reload(false)} onClose={closeThread}
                    onAction={(action) => threadId && act(action, [openRow ?? { threadId }])} onLabel={() => threadId && setLabelTargets([openRow ?? { threadId }])} onNavigate={(href) => router.push(href)}
                  />
                </div>
              ),
            },
          ]}
        />
      </div>

      <LabelDialog open={labelTargets !== null} onClose={() => setLabelTargets(null)} count={labelTargets?.length ?? 0} labels={labels} current={labelCurrent} onApply={(action) => labelTargets && act(action, labelTargets)} />
      <ShortcutsDialog open={help.open} onClose={help.onClose} />
      <RecentChanges refreshKey={recentTick} open={recent.open} onClose={recent.onClose} onUndo={actions.undoBatch} subjectOf={(id) => rows.find((row) => row.threadId === id)?.subject ?? null} />
    </>
  );
}
