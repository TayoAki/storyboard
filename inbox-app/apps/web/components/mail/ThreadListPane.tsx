"use client";

import { useCallback, type ReactNode, type RefObject } from "react";
import { Button, EmptyState, ErrorState, IconButton, ProgressBar, Skeleton, Tooltip, VirtualList } from "@/components/ui";
import { useMailRights } from "./Rights";
import { dateSection, rowHeight, ThreadRowView, useHydrated, type Density } from "./ThreadRowView";
import { VIEWS, type MailAction, type MailFilters, type ThreadRow } from "./types";
import type { Progress } from "./useMailActions";
import type { ThreadList } from "./useThreadList";

type Props = {
  list: ThreadList;
  filters: MailFilters;
  density: Density;
  /** The list has the whole screen: one line for each conversation. */
  wide: boolean;
  /** At the right end of the bar above the list. */
  tools: ReactNode;
  selection: ReadonlySet<string>;
  selectedRows: ThreadRow[];
  onSelect: (row: ThreadRow, range: boolean) => void;
  onSelectAll: (all: boolean) => void;
  activeIndex: number;
  onActiveChange: (index: number) => void;
  onOpen: (row: ThreadRow) => void;
  onStar: (row: ThreadRow) => void;
  /** A change for one conversation, from its row. */
  onAct: (row: ThreadRow, action: MailAction) => void;
  onSnoozeRow: (row: ThreadRow) => void;
  /** A change for the selected conversations. */
  onBulk: (action: MailAction) => void;
  onLabel: () => void;
  onSnooze: () => void;
  onClearFilters: () => void;
  progress: Progress;
  /** Wraps the scrolling list, so the screen can tell whether it is scrolled. */
  boxRef: RefObject<HTMLDivElement | null>;
  /** Shown in the empty inbox of a sandbox mailbox. */
  emptyAction?: ReactNode;
};

/** The list pane: selection bar, new-mail notice, the windowed list, and the paging status. */
export function ThreadListPane({ list, filters, density, wide, tools, selection, selectedRows, onSelect, onSelectAll, activeIndex, onActiveChange, onOpen, onStar, onAct, onSnoozeRow, onBulk, onLabel, onSnooze, onClearFilters, progress, boxRef, emptyAction }: Props) {
  const { rows } = list;
  const { act } = useMailRights();
  const picked = selectedRows.length;
  const allPicked = rows.length > 0 && picked >= rows.length;
  const filtered = !!filters.q || !!filters.unread;
  const view = VIEWS.find((entry) => entry.id === filters.view)!;
  const hydrated = useHydrated();
  const sectionOf = useCallback((row: ThreadRow) => dateSection(row.latestAt, new Date(), hydrated ? undefined : "UTC"), [hydrated]);
  const anyUnstarred = selectedRows.some((row) => !row.starred);

  const empty = filtered ? (
    <EmptyState
      compact
      icon="search"
      title={filters.q ? `Nothing matches “${filters.q}”` : "No unread conversations here"}
      description={filters.q ? `Searched ${filters.label ? `the label “${filters.label}”` : view.label}${filters.unread ? ", unread only" : ""}. Try fewer words, or look in All mail.` : "Everything in this view has been read."}
      action={<Button onClick={onClearFilters}>Clear search and filters</Button>}
    />
  ) : (
    <EmptyState compact icon={filters.label ? "tag" : view.icon} title={filters.label ? `Nothing labelled “${filters.label}”` : `${view.label} is empty`} description={filters.label ? "Conversations you give this label show up here." : view.empty} action={emptyAction} />
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div className="mail-bar">
        {act && <input
          type="checkbox"
          aria-label={allPicked ? "Unselect all" : `Select all ${rows.length} loaded conversations`}
          checked={allPicked}
          ref={(element) => {
            if (element) element.indeterminate = picked > 0 && !allPicked;
          }}
          disabled={rows.length === 0}
          onChange={(event) => onSelectAll(event.target.checked)}
        />}
        {picked > 0 ? (
          <div role="toolbar" aria-label="Change the selected conversations" style={{ display: "flex", alignItems: "center", gap: 2, flex: 1, minWidth: 0, flexWrap: "wrap" }}>
            <strong style={{ marginRight: "var(--s-2)" }} aria-live="polite">{picked.toLocaleString("en")} selected</strong>
            {filters.view === "archived"
              ? <Tooltip content="Move to inbox" decorative><IconButton size="sm" icon="inbox" label="Move to inbox" onClick={() => onBulk({ op: "unarchive" })} /></Tooltip>
              : <Tooltip content="Archive" decorative><IconButton size="sm" icon="archive" label="Archive" onClick={() => onBulk({ op: "archive" })} /></Tooltip>}
            <Tooltip content="Snooze" decorative><IconButton size="sm" icon="clock" label="Snooze" onClick={onSnooze} /></Tooltip>
            <Tooltip content="Mark read" decorative><IconButton size="sm" icon="eye" label="Mark read" onClick={() => onBulk({ op: "mark_read" })} /></Tooltip>
            <Tooltip content="Mark unread" decorative><IconButton size="sm" icon="mail" label="Mark unread" onClick={() => onBulk({ op: "mark_unread" })} /></Tooltip>
            <Tooltip content={anyUnstarred ? "Star" : "Remove star"} decorative><IconButton size="sm" icon="star" label={anyUnstarred ? "Star" : "Remove star"} onClick={() => onBulk({ op: anyUnstarred ? "star" : "unstar" })} /></Tooltip>
            <Tooltip content="Labels" decorative><IconButton size="sm" icon="tag" label="Labels" onClick={onLabel} /></Tooltip>
            <Button size="sm" variant="ghost" onClick={() => onSelectAll(false)}>Clear</Button>
          </div>
        ) : (
          <>
            <span className="mail-bar-count">
              {list.loading ? "Loading…" : `${rows.length.toLocaleString("en")}${list.hasMore ? "+" : ""} ${rows.length === 1 && !list.hasMore ? "conversation" : "conversations"}${filters.q ? ` for “${filters.q}”` : ""}`}
            </span>
            {tools}
          </>
        )}
      </div>

      {progress && (
        <div style={{ padding: "var(--s-2) var(--s-3)", borderBottom: "1px solid var(--line)", flex: "none" }}>
          <ProgressBar label={`${progress.title}: ${progress.done.toLocaleString("en")} of ${progress.total.toLocaleString("en")}`} value={progress.done} max={progress.total} />
        </div>
      )}
      {list.incoming.length > 0 && (
        <div style={{ padding: "var(--s-1) var(--s-3)", borderBottom: "1px solid var(--line)", background: "var(--info-bg)", flex: "none" }} role="status">
          <Button size="sm" variant="ghost" icon="chevron-up" onClick={list.showIncoming}>
            {list.incoming.length === 1 ? "1 conversation has new mail" : `${list.incoming.length} conversations have new mail`}. Show
          </Button>
        </div>
      )}

      <div ref={boxRef} style={{ flex: 1, minHeight: 0 }}>
        {list.loading || (list.loadingMore && rows.length === 0) ? (
          <div style={{ padding: "var(--s-4)" }} aria-busy="true"><Skeleton lines={8} /></div>
        ) : list.error && rows.length === 0 ? (
          <div style={{ padding: "var(--s-4)" }}><ErrorState title="The list could not be loaded" message={list.error} action={<Button onClick={() => void list.refresh("replace")}>Try again</Button>} /></div>
        ) : (
          <VirtualList
            className={selection.size > 0 ? "mail-list mail-list-picking" : "mail-list"}
            label={filters.label ? `Conversations labelled ${filters.label}` : `${view.label} conversations`}
            rows={rows}
            rowKey={(row) => row.threadId}
            rowHeight={rowHeight(density, wide)}
            sectionOf={sectionOf}
            activeIndex={activeIndex}
            onActiveChange={onActiveChange}
            onActivate={onOpen}
            isSelected={(row) => selection.has(row.threadId)}
            onToggleSelect={(row) => act && onSelect(row, false)}
            onEndReached={() => void list.loadMore()}
            empty={empty}
            renderRow={(row, state) => <ThreadRowView row={row} density={density} wide={wide} view={filters.view} selected={state.selected} onSelect={onSelect} onStar={onStar} onAct={onAct} onSnooze={onSnoozeRow} />}
          />
        )}
      </div>

      {((list.loadingMore && rows.length > 0) || (list.error && rows.length > 0)) && (
        <div className="ui-muted" style={{ padding: "var(--s-1) var(--s-3)", borderTop: "1px solid var(--line)", flex: "none" }} role="status">
          {list.loadingMore ? "Loading more…" : <>More could not be loaded: {list.error} <Button size="sm" variant="ghost" onClick={() => void list.loadMore()}>Try again</Button></>}
        </div>
      )}
    </div>
  );
}
