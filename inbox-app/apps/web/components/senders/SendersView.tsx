"use client";

import { useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button, Card, DropdownMenu, EmptyState, IconButton, SearchInput, Switch, useHotkeys, type MenuItem } from "@/components/ui";
import type { Choice } from "@/components/categories/CategoryPicker";
import { useAssign } from "@/components/categories/useAssign";
import { useKept } from "@/components/useKept";
import { ArchiveRuns } from "./ArchiveRuns";
import { isSuggested, listed, LISTING, PERIODS, SHOW, sorted, type ListedSender, type Listing, type PeriodValue, type Sort } from "./filters";
import { SelectionBar } from "./SelectionBar";
import { SenderDrawer } from "./SenderDrawer";
import { SenderTable } from "./SenderTable";
import type { BatchRow } from "./types";
import { UnsubscribeDialog } from "./UnsubscribeLink";
import { useSenderActions } from "./useSenderActions";
import "./senders.css";

const PAGE = 50;

/** Bulk unsubscribe: one row of controls, one table, and a bar for whatever is selected. */
export function SendersView({ senders, categories, batches, period }: { senders: ListedSender[]; categories: Choice[]; batches: BatchRow[]; period: PeriodValue }) {
  const actions = useSenderActions();
  const sorting = useAssign();
  const router = useRouter();
  const path = usePathname();
  const [listing, setListing] = useState<Listing>(LISTING);
  const [sort, setSort] = useState<Sort>({ key: "emails", direction: "desc" });
  const [onlySuggested, setOnlySuggested] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [point, setPoint] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [unsubscribing, setUnsubscribing] = useState<string[]>([]);
  const [allRuns, setAllRuns] = useState(false);
  const [archive, setArchive] = useKept<"on" | "off">("senders-archive-old", "on");
  const archiveOld = archive === "on";
  const last = useRef<string | null>(null);
  const table = useRef<HTMLDivElement>(null);

  const byId = useMemo(() => new Map(senders.map((sender) => [sender.id, sender])), [senders]);
  const pick = (ids: Iterable<string>) => [...ids].map((id) => byId.get(id)).filter((sender): sender is ListedSender => Boolean(sender));
  const suggested = useMemo(() => senders.filter(isSuggested), [senders]);
  const matching = useMemo(() => {
    const found = onlySuggested ? listed(senders, { ...LISTING, query: listing.query, show: "all" }).filter((sender) => isSuggested(sender) || selected.has(sender.id)) : listed(senders, listing);
    return sorted(found, sort);
  }, [senders, listing, onlySuggested, selected, sort]);
  const rows = matching.slice(0, limit);
  const chosen = pick(selected);
  // A decided sender leaves the list, so the line below takes its place.
  const at = useRef(0);
  const found = rows.findIndex((sender) => sender.id === point);
  if (found >= 0) at.current = found;
  const current = rows[found >= 0 ? found : Math.min(at.current, rows.length - 1)];

  const set = (patch: Partial<Listing>) => {
    setListing((now) => ({ ...now, ...patch }));
    setLimit(PAGE);
    if (!("query" in patch)) setOnlySuggested(false);
  };
  const select = (id: string, on: boolean, range = false) => {
    const from = range && last.current ? rows.findIndex((sender) => sender.id === last.current) : -1;
    const to = rows.findIndex((sender) => sender.id === id);
    const ids = from >= 0 && to >= 0 ? rows.slice(Math.min(from, to), Math.max(from, to) + 1).map((sender) => sender.id) : [id];
    last.current = id;
    setSelected((now) => {
      const next = new Set(now);
      for (const one of ids) on ? next.add(one) : next.delete(one);
      return next;
    });
  };
  const clear = () => {
    setSelected(new Set());
    setOnlySuggested(false);
  };
  const toggleSuggested = () => {
    if (onlySuggested) return clear();
    setOnlySuggested(true);
    setSelected(new Set(suggested.map((sender) => sender.id)));
  };
  const stop = (list: ListedSender[]) => actions.stop(list, archiveOld);

  const move = (by: number) => {
    const next = rows[Math.max(0, Math.min(rows.length - 1, (current ? rows.indexOf(current) : -1) + by))];
    if (!next) return;
    setPoint(next.id);
    table.current?.querySelector(`[data-sender="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const ready = Boolean(current) && !actions.busy;
  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
    x: () => current && select(current.id, !selected.has(current.id)),
    o: () => current && setOpenId(current.id),
    // The same link a click would follow, so the page opens as the person's own act.
    u: () => ready && table.current?.querySelector<HTMLElement>(`[data-sender="${CSS.escape(current!.id)}"] a[data-do="unsubscribe"]`)?.click(),
    s: () => ready && !current!.blocked && void stop([current!]),
    y: () => ready && current!.status !== "kept" && void actions.act([current!], "keep"),
  }, { enabled: rows.length > 0 && !openId && unsubscribing.length === 0 });

  const show = SHOW.find((item) => item.id === listing.show)!;
  const showItems: MenuItem[] = SHOW.flatMap((item): MenuItem[] => [
    { label: item.label, checked: !onlySuggested && item.id === listing.show, onSelect: () => set({ show: item.id }) },
    ...(item.id === "all" ? [{ type: "separator" } as const] : []),
  ]);
  if (listing.show === "review") showItems.push({ type: "separator" }, { label: "Only with an unsubscribe link", checked: listing.onlyWithLink, onSelect: () => set({ onlyWithLink: !listing.onlyWithLink }) });
  const categoryItems: MenuItem[] = [
    { label: "Any category", checked: !listing.category, onSelect: () => set({ category: "" }) },
    { type: "separator" },
    ...categories.map((item) => ({ label: item.name, checked: listing.category === item.id, onSelect: () => set({ category: item.id }) })),
    { label: "No category", checked: listing.category === "-", onSelect: () => set({ category: "-" }) },
  ];
  const narrowed = listing.query.trim() !== "" || listing.category !== "" || listing.onlyWithLink;

  return (
    <div className="bulk">
      <div className="bulk-bar" role="group" aria-label="Which senders to show">
        <DropdownMenu placement="bottom-start" label="Which senders" trigger={<Button icon={show.icon} iconEnd="chevron-down">{show.label}</Button>} items={showItems} />
        <DropdownMenu
          placement="bottom-start" label="Period" trigger={<Button icon="calendar" iconEnd="chevron-down">{PERIODS.find((item) => item.value === period)!.label}</Button>}
          items={PERIODS.map((item) => ({ label: item.label, checked: item.value === period, onSelect: () => router.push(`${path}?days=${item.value}`, { scroll: false }) }))}
        />
        <SearchInput className="bulk-search" aria-label="Search senders" placeholder="Search senders" value={listing.query} onChange={(query) => set({ query })} />
        {(suggested.length > 0 || onlySuggested) && (
          <Button className="bulk-suggest" icon="zap" aria-pressed={onlySuggested} title="You get a lot from them and hardly read it" onClick={toggleSuggested}>
            {onlySuggested ? `Showing ${suggested.length} suggested` : `Select ${suggested.length} suggested`}
          </Button>
        )}
        {listing.category && <Button variant="ghost" iconEnd="close" onClick={() => set({ category: "" })}>{categories.find((item) => item.id === listing.category)?.name ?? "No category"}</Button>}
        <span className="bulk-end">
          <Switch label="Archive on unsubscribe" checked={archiveOld} onChange={(event) => setArchive(event.target.checked ? "on" : "off")} />
          <DropdownMenu label="Category" trigger={<IconButton icon="tag" label="Filter by category" size="sm" />} items={categoryItems} />
        </span>
      </div>

      <ArchiveRuns batches={batches} all={allRuns} onAll={setAllRuns} />

      <Card flush>
        {rows.length === 0 ? (
          narrowed
            ? <EmptyState icon="search" title="No senders match" action={<Button size="sm" onClick={() => set({ ...LISTING, show: listing.show })}>Clear search and filters</Button>} />
            : listing.show === "review"
              ? <EmptyState icon="check-circle" title="All caught up" description="New senders are listed here when their first email arrives." action={<Button size="sm" onClick={() => set({ show: "all" })}>Show all senders</Button>} />
              : <EmptyState icon="users" title="Nobody here" description="Senders you put here are listed with what they sent in the period." />
        ) : (
          <div ref={table}>
            <SenderTable
              senders={rows} selected={selected} current={current?.id ?? null} sort={sort} archiveOld={archiveOld} actions={actions}
              onSort={(key) => setSort((now) => ({ key, direction: now.key === key ? (now.direction === "desc" ? "asc" : "desc") : key === "emails" ? "desc" : "asc" }))}
              onSelect={select} onSelectAll={(on) => setSelected(on ? new Set([...selected, ...rows.map((sender) => sender.id)]) : new Set())}
              onPoint={(id) => id !== point && setPoint(id)} onOpen={(sender) => setOpenId(sender.id)} onStop={(sender) => void stop([sender])}
            />
          </div>
        )}
        {matching.length > PAGE && (
          <div className="bulk-more">
            {limit < matching.length ? <Button variant="ghost" size="sm" icon="chevron-down" onClick={() => setLimit(limit + PAGE)}>Show more</Button> : <Button variant="ghost" size="sm" icon="chevron-up" onClick={() => setLimit(PAGE)}>Show less</Button>}
            <span className="ui-muted">{rows.length.toLocaleString("en")} of {matching.length.toLocaleString("en")}</span>
          </div>
        )}
      </Card>

      {chosen.length > 0 && (
        <SelectionBar
          senders={chosen} categories={categories} actions={actions} sorting={sorting} onClear={clear}
          onUnsubscribe={() => setUnsubscribing(chosen.map((sender) => sender.id))} onStop={() => stop(chosen)}
          onSort={async () => { const run = await sorting.sortWithAi(chosen); if (run) router.push(`/categories/run/${run}`); }}
        />
      )}
      <SenderDrawer categories={categories} sender={openId ? (byId.get(openId) ?? null) : null} onClose={() => setOpenId(null)} actions={actions} onUnsubscribe={(sender) => setUnsubscribing([sender.id])} />
      <UnsubscribeDialog senders={pick(unsubscribing)} actions={actions} archiveOld={archiveOld} onClose={(done) => { setUnsubscribing([]); if (done) clear(); }} />
    </div>
  );
}
