"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Dialog, EmptyState, Icon, type IconName } from "@/components/ui";
import { count } from "./format";

export type BarItem = { key: string; label: string; /** A second line of sight for the same thing, such as the address behind a name. */ title?: string; value: number; href?: string };
export type BarTab = { id: string; label: string; items: BarItem[] };

const FIRST = 8;

function Bars({ items, max }: { items: BarItem[]; max: number }) {
  return (
    <ol className="bar-list">
      {items.map((item) => (
        <li key={item.key}>
          <span style={{ width: `${Math.max(1, (item.value / max) * 100)}%` }} aria-hidden="true" />
          {item.href ? <Link href={item.href} title={item.title}>{item.label}</Link> : <em title={item.title}>{item.label}</em>}
          <strong>{count(item.value)}</strong>
        </li>
      ))}
    </ol>
  );
}

/** The longest bars first, with the rest behind a button. */
export function BarListCard({ title, icon, tabs, empty = "Nothing in this period" }: { title: string; icon: IconName; tabs: BarTab[]; empty?: string }) {
  const [picked, setPicked] = useState(tabs[0]!.id);
  const [all, setAll] = useState(false);
  const { items } = tabs.find((tab) => tab.id === picked) ?? tabs[0]!;
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <section className="bar-card" aria-label={title}>
      <header>
        <div role="group" aria-label={`${title} by`}>{tabs.map((tab) => <button key={tab.id} type="button" aria-pressed={tab.id === picked} onClick={() => setPicked(tab.id)}>{tab.label}</button>)}</div>
        <span><Icon name={icon} size={14} /> {title}</span>
      </header>
      {items.length === 0 ? <EmptyState compact title={empty} description="Choose a longer period." /> : <Bars items={items.slice(0, FIRST)} max={max} />}
      {items.length > FIRST && <footer><Button size="sm" onClick={() => setAll(true)}>View more</Button></footer>}
      <Dialog open={all} onClose={() => setAll(false)} title={title} size="lg"><Bars items={items} max={max} /></Dialog>
    </section>
  );
}
