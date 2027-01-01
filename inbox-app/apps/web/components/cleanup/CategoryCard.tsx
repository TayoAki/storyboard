"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Choice } from "@/components/categories/CategoryPicker";
import { plural } from "@/components/categories/text";
import { useAssign } from "@/components/categories/useAssign";
import type { DetailData } from "@/components/senders/types";
import { apiRequest, Avatar, Button, Checkbox, DateTime, DropdownMenu, Icon, IconButton, Skeleton, type IconName } from "@/components/ui";
import { left, type BulkChoice, type GroupSender, type SenderGroup } from "./groups";

/** The categories a mailbox starts with have their own picture; one the person made gets the tag. */
const ICON: Record<string, IconName> = {
  customers: "users", suppliers: "edit", team: "chat", personal: "user", money: "lock", receipts: "check-circle", newsletters: "mail", apps: "grid", marketing: "star",
};

type Props = {
  group: SenderGroup;
  action: BulkChoice;
  open: boolean;
  onToggle: () => void;
  skipped: Set<string>;
  onSkip: (ids: string[], on: boolean) => void;
  working: boolean;
  onRun: (senders: GroupSender[]) => void;
  categories: Choice[];
};

export function CategoryCard({ group, action, open, onToggle, skipped, onSkip, working, onRun, categories }: Props) {
  const todo = group.senders.filter((sender) => left(sender, action) > 0);
  const chosen = todo.filter((sender) => !skipped.has(sender.id));
  const emails = chosen.reduce((sum, sender) => sum + left(sender, action), 0);
  const done = todo.length === 0;
  const listId = `bulk-${group.id ?? "none"}`;
  const verb = action === "archive" ? "Archive" : "Mark read";
  return (
    <section className="bulk-card" data-done={done || undefined} aria-label={group.name}>
      <div className="bulk-card-head" onClick={onToggle}>
        <span className="bulk-tile" data-color={group.color} aria-hidden="true"><Icon name={group.id === null ? "help" : (ICON[group.name.toLowerCase()] ?? "tag")} size={20} /></span>
        <div>
          <h2>{group.name}</h2>
          <p>{plural(group.senders.length, "sender")}{!done && <>, {plural(emails, "email")}</>}</p>
        </div>
        {done ? (
          <span className="bulk-done"><Icon name="check" size={18} /> {action === "archive" ? "Archived" : "All read"}</span>
        ) : (
          <Button size="sm" variant="primary" icon={action === "archive" ? "archive" : "check"} disabled={chosen.length === 0} loading={working} onClick={(event) => { event.stopPropagation(); onRun(chosen); }}>
            {open || chosen.length < todo.length ? `${verb} ${chosen.length} of ${todo.length}` : `${verb} all`}
          </Button>
        )}
        <IconButton icon={open ? "chevron-up" : "chevron-down"} size="sm" label={open ? `Hide the senders in ${group.name}` : `Show the senders in ${group.name}`} aria-expanded={open} aria-controls={listId} onClick={(event) => { event.stopPropagation(); onToggle(); }} />
      </div>
      {open && (
        <ul id={listId}>
          {!done && (
            <li className="bulk-all">
              <Checkbox label={`${chosen.length} of ${todo.length} selected`} checked={chosen.length === todo.length} onChange={(event) => onSkip(todo.map((sender) => sender.id), !event.target.checked)} />
            </li>
          )}
          {group.senders.map((sender) => <SenderLine key={sender.id} sender={sender} group={group} action={action} picked={!skipped.has(sender.id)} onPick={(on) => onSkip([sender.id], !on)} categories={categories} />)}
        </ul>
      )}
    </section>
  );
}

function SenderLine({ sender, group, action, picked, onPick, categories }: { sender: GroupSender; group: SenderGroup; action: BulkChoice; picked: boolean; onPick: (on: boolean) => void; categories: Choice[] }) {
  const { assign } = useAssign();
  const [open, setOpen] = useState(false);
  const name = sender.name || sender.email;
  const count = left(sender, action);
  return (
    <li>
      <div className="bulk-line" onClick={() => setOpen(!open)}>
        <span onClick={(event) => event.stopPropagation()}><Checkbox label={<span className="ui-sr-only">Select {name}</span>} checked={count > 0 && picked} disabled={count === 0} onChange={(event) => onPick(event.target.checked)} /></span>
        <Avatar name={name} size={28} />
        <div className="bulk-who"><strong>{name}</strong>{sender.name && <span>{sender.email}</span>}</div>
        <span className="bulk-count">{count > 0 ? plural(count, "email") : action === "archive" ? "Archived" : "All read"}</span>
        <span onClick={(event) => event.stopPropagation()}>
          <DropdownMenu
            label={`Category for ${name}`} trigger={<IconButton icon="edit" size="sm" label={`Change the category of ${name}`} />}
            items={[...categories.map((item) => ({ label: item.name, checked: item.id === group.id, onSelect: () => void assign([sender], item) })), { type: "separator" }, { label: "No category", checked: group.id === null, onSelect: () => void assign([sender], null) }]}
          />
        </span>
        <IconButton icon={open ? "chevron-up" : "chevron-down"} size="sm" label={`${open ? "Hide" : "Show"} the latest emails from ${name}`} aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen(!open); }} />
      </div>
      {open && <LatestEmails id={sender.id} />}
    </li>
  );
}

function LatestEmails({ id }: { id: string }) {
  const [emails, setEmails] = useState<DetailData["emails"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    void apiRequest<DetailData>(`/api/senders/${id}`, { method: "GET" }).then((result) => {
      if (!here) return;
      if (result.ok) setEmails(result.data.emails);
      else setError(result.error);
    });
    return () => { here = false; };
  }, [id]);
  if (error) return <p className="bulk-latest ui-muted" role="alert">{error}</p>;
  if (!emails) return <div className="bulk-latest"><Skeleton lines={2} /></div>;
  return (
    <ul className="bulk-latest">
      {emails.slice(0, 8).map((email) => <li key={email.messageId}><Link href={`/activity/${email.decisionId}`}>{email.subject || "(no subject)"}</Link><DateTime value={email.at} dateOnly /></li>)}
      {emails.length === 0 && <li className="ui-muted">No emails recorded.</li>}
    </ul>
  );
}
