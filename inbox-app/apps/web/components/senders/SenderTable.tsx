"use client";

import { Avatar, Badge, Button, Checkbox, cx, DropdownMenu, Icon, IconButton, Tooltip, type MenuItem } from "@/components/ui";
import { isOpen, isSuggested, readShare, type ListedSender, type Sort } from "./filters";
import { displayName } from "./types";
import { UnsubscribeButton } from "./UnsubscribeLink";
import type { SenderActions } from "./useSenderActions";

const hidden = (text: string) => <span className="ui-sr-only">{text}</span>;

type Props = {
  senders: ListedSender[];
  selected: Set<string>;
  current: string | null;
  sort: Sort;
  onSort: (key: Sort["key"]) => void;
  /** `range`: shift was held, so everything since the last choice is meant. */
  onSelect: (id: string, on: boolean, range: boolean) => void;
  onSelectAll: (on: boolean) => void;
  onPoint: (id: string) => void;
  onOpen: (sender: ListedSender) => void;
  onStop: (sender: ListedSender) => void;
  archiveOld: boolean;
  actions: SenderActions;
};

/** One line per sender: who, how many emails, how much of it was read, and what to do about it. */
export function SenderTable({ senders, selected, current, sort, onSort, onSelect, onSelectAll, onPoint, onOpen, onStop, archiveOld, actions }: Props) {
  const all = senders.length > 0 && senders.every((sender) => selected.has(sender.id));
  const head = (key: Sort["key"], label: string) => (
    <th scope="col" data-col={key} aria-sort={sort.key === key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className="ui-th-sort" onClick={() => onSort(key)}>
        {label}
        <Icon name={sort.key !== key ? "sort" : sort.direction === "asc" ? "chevron-up" : "chevron-down"} size={14} className={cx(sort.key !== key && "ui-th-idle")} />
      </button>
    </th>
  );
  return (
    <table className="ui-table bulk-table">
      <caption className="ui-sr-only">Senders</caption>
      <thead>
        <tr>
          <th scope="col" data-col="select"><Checkbox label={hidden("Select every sender in the list")} checked={all} onChange={(event) => onSelectAll(event.target.checked)} /></th>
          {head("sender", "From")}
          {head("emails", "Emails")}
          {head("read", "Read")}
          <th scope="col"><span className="ui-sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {senders.map((sender) => (
          <tr key={sender.id} data-sender={sender.id} data-current={sender.id === current || undefined} data-selected={selected.has(sender.id) || undefined} onMouseMove={() => onPoint(sender.id)} onClick={() => onOpen(sender)}>
            <td data-col="select" onClick={(event) => event.stopPropagation()}>
              <Checkbox label={hidden(`Select ${sender.email}`)} checked={selected.has(sender.id)} onChange={(event) => onSelect(sender.id, event.target.checked, (event.nativeEvent as MouseEvent).shiftKey === true)} />
            </td>
            <td data-col="sender">
              <div className="bulk-from">
                <Avatar name={displayName(sender)} size={32} />
                <div>
                  <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(sender); }}>{displayName(sender)}</button>
                  {sender.name && <span>{sender.email}</span>}
                </div>
              </div>
            </td>
            <td data-col="emails">{sender.emails.toLocaleString("en")}<span className="bulk-unit"> email{sender.emails === 1 ? "" : "s"}</span></td>
            <td data-col="read"><ReadBar sender={sender} /></td>
            <td data-col="actions" onClick={(event) => event.stopPropagation()}>
              <div className="bulk-actions"><RowActions sender={sender} onOpen={onOpen} onStop={onStop} archiveOld={archiveOld} actions={actions} /></div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** How much of their email was read. Amber when it is a case for stopping them. */
function ReadBar({ sender }: { sender: ListedSender }) {
  const share = readShare(sender);
  if (share === null) return <span className="ui-muted" title="Not known for these emails">–</span>;
  const percent = Math.round(share * 100);
  return (
    <span className="bulk-read" data-low={isSuggested(sender) || undefined} title={`${sender.read} of ${sender.readKnown} read`}>
      <span aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>
      {percent}%<span className="bulk-unit"> read</span>
    </span>
  );
}

function RowActions({ sender, onOpen, onStop, archiveOld, actions }: Pick<Props, "onOpen" | "onStop" | "archiveOld" | "actions"> & { sender: ListedSender }) {
  const act = (action: Parameters<SenderActions["act"]>[1]) => void actions.act([sender], action);
  const more: MenuItem[] = [
    { label: "Quick look", icon: "eye", onSelect: () => onOpen(sender) },
    { label: "Open their page", icon: "arrow-right", href: `/senders/${sender.id}` },
    { type: "separator" },
    sender.blocked ? { label: "See them again", icon: "inbox", onSelect: () => act("unblock") } : { label: "Stop seeing them", icon: "archive", onSelect: () => onStop(sender) },
    { label: "Archive their emails", icon: "archive", onSelect: () => void actions.archive([sender]) },
  ];
  return (
    <>
      {isOpen(sender) ? (
        <>
          <Button size="sm" variant="ghost" icon="check" data-do="keep" onClick={() => act("keep")}>Keep</Button>
          {sender.unsubscribeWay !== "none"
            ? <UnsubscribeButton sender={sender} actions={actions} archiveOld={archiveOld} size="sm" variant="secondary" />
            : <Tooltip content="They offer no way to unsubscribe. Their new emails will skip your inbox."><Button size="sm" data-do="stop" className="bulk-stop" onClick={() => onStop(sender)}>Stop</Button></Tooltip>}
        </>
      ) : (
        <>
          {sender.blocked ? <Badge tone="warn" icon="archive">Not shown</Badge> : sender.status === "kept" ? <Badge tone="good" icon="check">Kept</Badge> : sender.unsubscribeState === "asking" ? <Badge tone="info" icon="clock">Asking them</Badge> : sender.unsubscribeState === "needs_you" ? <Badge tone="warn">Needs you</Badge> : <Badge tone="info" icon="check">Unsubscribed</Badge>}
          <Button size="sm" variant="ghost" onClick={() => act(sender.blocked ? "unblock" : "reset")}>{sender.blocked ? "See them again" : "Move to review"}</Button>
        </>
      )}
      <DropdownMenu label={`More for ${sender.email}`} trigger={<IconButton icon="more" label={`More for ${sender.email}`} size="sm" />} items={more} />
    </>
  );
}
