"use client";

import type { Choice } from "@/components/categories/CategoryPicker";
import type { useAssign } from "@/components/categories/useAssign";
import { Button, DropdownMenu, IconButton, type MenuItem } from "@/components/ui";
import type { ListedSender } from "./filters";
import type { SenderActions } from "./useSenderActions";

type Props = {
  senders: ListedSender[];
  categories: Choice[];
  actions: SenderActions;
  sorting: ReturnType<typeof useAssign>;
  onClear: () => void;
  onUnsubscribe: () => Promise<boolean>;
  onStop: () => Promise<boolean>;
  onSort: () => void;
};

/** Floats above the list while senders are selected. */
export function SelectionBar({ senders, categories, actions, sorting, onClear, onUnsubscribe, onStop, onSort }: Props) {
  const then = async (run: Promise<boolean>) => void ((await run) && onClear());
  const allKept = senders.every((sender) => sender.status === "kept");
  const canUnsubscribe = senders.every((sender) => sender.status !== "unsubscribed");
  const anyWay = senders.some((sender) => sender.unsubscribeWay !== "none");
  const busy = actions.busy || sorting.busy;
  const more: MenuItem[] = [
    { label: "Stop seeing them", icon: "archive", onSelect: () => void then(onStop()) },
    ...(senders.some((sender) => sender.blocked) ? [{ label: "See them again", icon: "inbox" as const, onSelect: () => void then(actions.act(senders, "unblock")) }] : []),
    { type: "separator" },
    { label: "Sort with AI", icon: "zap", onSelect: onSort },
    { label: "Let rules and AI decide", icon: "undo", onSelect: () => void then(sorting.release(senders)) },
  ];
  const into: MenuItem[] = [
    ...categories.map((category) => ({ label: category.name, onSelect: () => void then(sorting.assign(senders, category)) })),
    { type: "separator" },
    { label: "No category", onSelect: () => void then(sorting.assign(senders, null)) },
  ];
  return (
    <div className="bulk-float" role="region" aria-label="Actions for the selected senders">
      <IconButton icon="close" size="sm" label="Clear the selection" onClick={onClear} />
      <strong aria-live="polite">{senders.length.toLocaleString("en")} selected</strong>
      <i aria-hidden="true" />
      {canUnsubscribe && (anyWay
        ? <Button size="sm" variant="primary" loading={busy} onClick={() => void then(onUnsubscribe())}>Unsubscribe</Button>
        : <Button size="sm" variant="primary" loading={busy} onClick={() => void then(onStop())}>Stop</Button>)}
      <Button size="sm" variant="ghost" icon={allKept ? "undo" : "check"} loading={busy} onClick={() => void then(actions.act(senders, allKept ? "reset" : "keep"))}>{allKept ? "Move to review" : "Keep"}</Button>
      <Button size="sm" variant="ghost" icon="archive" loading={busy} onClick={() => void then(actions.archive(senders))}>Archive</Button>
      <DropdownMenu placement="top-end" label="Category for the selected senders" trigger={<IconButton icon="tag" size="sm" label="Category for the selected senders" />} items={into} />
      <DropdownMenu placement="top-end" label="More for the selected senders" trigger={<IconButton icon="more" size="sm" label="More for the selected senders" />} items={more} />
    </div>
  );
}
