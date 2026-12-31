"use client";

import Link from "next/link";
import { useState } from "react";
import { Card, IconButton, Row } from "@/components/ui";
import { IfMay } from "./Rights";
import { useSave } from "./useSave";

/** The user's inbox tabs in the order they are shown. */
export function TabOrder({ tabs: initial }: { tabs: { id: string; name: string; what: string }[] }) {
  const [tabs, setTabs] = useState(initial);
  const { save, busy, problem } = useSave();
  const move = async (index: number, by: 1 | -1) => {
    const next = [...tabs];
    [next[index], next[index + by]] = [next[index + by]!, next[index]!];
    const before = tabs;
    setTabs(next);
    if (!(await save("/api/mail/tabs/order", { method: "PUT", body: { ids: next.map((tab) => tab.id) } }, { done: "Order saved" }))) setTabs(before);
  };
  return (
    <Card flush title="Your tabs" description={problem ?? "“Everything” comes first, and “Everything else” holds what no tab matches."}>
      <ol className="mail-results">
        {tabs.map((tab, index) => (
          <li key={tab.id}>
            <div style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}><Link href={`/mail/tabs/${encodeURIComponent(tab.id)}`}>{tab.name}</Link><div className="ui-muted">{tab.what}</div></div>
            <IfMay need="act"><Row gap={1} nowrap>
              <IconButton icon="chevron-up" size="sm" label={`Move ${tab.name} up`} disabled={busy || index === 0} onClick={() => void move(index, -1)} />
              <IconButton icon="chevron-down" size="sm" label={`Move ${tab.name} down`} disabled={busy || index === tabs.length - 1} onClick={() => void move(index, 1)} />
            </Row></IfMay>
          </li>
        ))}
      </ol>
    </Card>
  );
}
