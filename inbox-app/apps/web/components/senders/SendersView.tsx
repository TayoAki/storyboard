"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Card, DropdownMenu, Grow, Row, Stack, Tabs } from "@/components/ui";
import type { Choice } from "@/components/categories/CategoryPicker";
import { useAssign } from "@/components/categories/useAssign";
import { SenderDrawer } from "./SenderDrawer";
import { SendersTable } from "./SendersTable";
import { Suggestions } from "./Suggestions";
import type { SenderRow } from "./types";
import { UnsubscribeDialog } from "./UnsubscribeLink";
import { useSenderActions } from "./useSenderActions";

/** The senders screen: a "worth a look" list, the full table, bulk actions and the detail drawer. */
export function SendersView({ senders, categories }: { senders: SenderRow[]; categories: Choice[] }) {
  const actions = useSenderActions();
  const sorting = useAssign();
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [unsubscribing, setUnsubscribing] = useState<string[]>([]);

  const byId = useMemo(() => new Map(senders.map((sender) => [sender.id, sender])), [senders]);
  const pick = (ids: Iterable<string>) => [...ids].map((id) => byId.get(id)).filter((sender): sender is SenderRow => Boolean(sender));
  const chosen = pick(selected);
  const suggested = useMemo(() => senders.filter((sender) => sender.suggestion).sort((a, b) => b.suggestion!.score - a.suggestion!.score), [senders]);
  // Opens on what there is to decide, when there is something.
  const [tab, setTab] = useState(suggested.length > 0 ? "suggested" : "all");

  const select = (ids: string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  const clear = () => setSelected(new Set());
  const bulk = async (run: () => Promise<boolean>) => {
    if (await run()) clear();
  };
  async function sortWithAi() {
    const run = await sorting.sortWithAi(chosen);
    if (run) router.push(`/categories/run/${run}`);
  }
  const anyBlocked = chosen.some((sender) => sender.blocked);

  return (
    <Stack gap={4}>
      <Tabs
        label="Senders"
        value={tab}
        onChange={setTab}
        items={[
          {
            id: "suggested",
            label: <>Worth a look {suggested.length > 0 && <Badge tone="accent">{suggested.length}</Badge>}</>,
            content: <Suggestions senders={suggested} actions={actions} onOpen={(sender) => setOpenId(sender.id)} />,
          },
          {
            id: "all",
            label: "All senders",
            content: <SendersTable senders={senders} categories={categories} selected={selected} onSelect={select} onOpen={(sender) => setOpenId(sender.id)} onUnsubscribe={(list) => setUnsubscribing(list.map((s) => s.id))} actions={actions} />,
          },
        ]}
      />

      {chosen.length > 0 && (
        <Card tone="good" role="region" aria-label="Actions for the selected senders" style={{ position: "sticky", bottom: "var(--s-3)", zIndex: 2, boxShadow: "var(--shadow-lg)" }}>
          <Row gap={3}>
            <Grow style={{ flexBasis: 140 }}>
              <strong>
                {chosen.length} sender{chosen.length === 1 ? "" : "s"} selected
              </strong>
            </Grow>
            <Row gap={2}>
              <DropdownMenu
                label="Category for the selected senders"
                trigger={<Button size="sm" icon="tag" iconEnd="chevron-down" loading={sorting.busy}>Category</Button>}
                items={[
                  ...categories.map((category) => ({ label: category.name, onSelect: () => void bulk(() => sorting.assign(chosen, category)) })),
                  { label: "No category", onSelect: () => void bulk(() => sorting.assign(chosen, null)) },
                  { type: "separator" as const },
                  { label: "Let rules and AI decide", icon: "undo" as const, onSelect: () => void bulk(() => sorting.release(chosen)) },
                  { label: "Sort with AI now", icon: "zap" as const, onSelect: () => void sortWithAi() },
                ]}
              />
              <Button size="sm" icon="check" loading={actions.busy} onClick={() => bulk(() => actions.act(chosen, "keep"))}>Keep</Button>
              <Button size="sm" onClick={() => setUnsubscribing(chosen.map((sender) => sender.id))}>Unsubscribe</Button>
              <Button size="sm" icon="archive" loading={actions.busy} onClick={() => bulk(() => actions.act(chosen, "block"))}>Stop seeing them</Button>
              {anyBlocked && <Button size="sm" loading={actions.busy} onClick={() => bulk(() => actions.act(chosen, "unblock"))}>See them again</Button>}
              <Button size="sm" loading={actions.busy} onClick={() => bulk(() => actions.archive(chosen))}>Archive their emails</Button>
              <Button size="sm" variant="ghost" onClick={clear}>Clear</Button>
            </Row>
          </Row>
        </Card>
      )}

      <SenderDrawer categories={categories} sender={openId ? (byId.get(openId) ?? null) : null} onClose={() => setOpenId(null)} actions={actions} onUnsubscribe={(sender) => setUnsubscribing([sender.id])} />
      <UnsubscribeDialog
        senders={pick(unsubscribing)}
        actions={actions}
        onClose={() => {
          setUnsubscribing([]);
          clear();
        }}
      />
    </Stack>
  );
}
