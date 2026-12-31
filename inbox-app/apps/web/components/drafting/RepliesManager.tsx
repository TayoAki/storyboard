"use client";

import { useMemo, useState } from "react";
import {
  Badge, Button, Card, Checkbox, DropdownMenu, EmptyState, FilterBar, Grow, IconButton, RelativeTime, Row, SearchInput, Stack, useApi, useConfirm, useToast,
} from "@/components/ui";
import { ReplyEditor, type ReplyItem } from "./ReplyEditor";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function matches(reply: ReplyItem, query: string): boolean {
  const text = `${reply.title}\n${reply.body}\n${reply.useWhen ?? ""}\n${reply.tags.join(" ")}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

/** The saved replies: search, add, edit, duplicate, archive, bring back, delete, reorder. */
export function RepliesManager({ replies, me }: { replies: ReplyItem[]; me: { name: string | null; company: string | null } }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<ReplyItem | "new" | null>(null);

  const active = useMemo(() => replies.filter((reply) => !reply.archived), [replies]);
  const archivedCount = replies.length - active.length;
  const visible = (showArchived ? replies : active).filter((reply) => !query.trim() || matches(reply, query));
  // Reordering moves a reply among the active ones, so it is only offered when the whole active list is on screen.
  const canReorder = !query.trim();

  async function move(reply: ReplyItem, direction: -1 | 1) {
    const ids = active.map((entry) => entry.id);
    const from = ids.indexOf(reply.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    const result = await api.run("/api/drafting/snippets/reorder", { body: { ids } });
    if (!result.ok) toast.error("Could not move the reply", result.error);
  }

  async function duplicate(reply: ReplyItem) {
    const result = await api.run(`/api/drafting/snippets/${reply.id}/duplicate`);
    if (result.ok) toast.success("Copy added", `${reply.title} (copy)`);
    else toast.error("Could not copy the reply", result.error);
  }

  async function archive(reply: ReplyItem, archived: boolean) {
    const result = await api.run(`/api/drafting/snippets/${reply.id}`, { method: "PATCH", body: { archived } });
    if (!result.ok) return toast.error(archived ? "Could not archive the reply" : "Could not bring the reply back", result.error);
    if (archived) toast({ title: "Reply archived", description: "Drafts no longer use it.", action: { label: "Undo", onClick: () => void archive(reply, false) } });
    else toast.success("Reply is back in use", reply.title);
  }

  async function remove(reply: ReplyItem) {
    if (!(await confirm({ title: `Delete “${reply.title}” for good?`, message: "The text cannot be brought back. Drafts already written keep their record of it.", confirmLabel: "Delete", danger: true }))) return;
    const result = await api.run(`/api/drafting/snippets/${reply.id}`, { method: "DELETE" });
    if (result.ok) toast.success("Reply deleted", reply.title);
    else toast.error("Could not delete the reply", result.error);
  }

  return (
    <Stack gap={4}>
      <FilterBar label="Find a saved reply">
        <Grow style={{ flexBasis: 220 }}><SearchInput aria-label="Search saved replies" placeholder="Search title, text and tags" value={query} onChange={setQuery} /></Grow>
        {archivedCount > 0 && <Checkbox label={`Show archived (${archivedCount})`} checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} />}
        <Button variant="primary" icon="plus" onClick={() => setEditing("new")}>New reply</Button>
      </FilterBar>

      {replies.length === 0 ? (
        <EmptyState icon="reply" title="No saved replies yet" description="Save an answer you write often. When an email asks about the same thing, the draft starts from your words." action={<Button variant="primary" icon="plus" onClick={() => setEditing("new")}>New reply</Button>} />
      ) : visible.length === 0 ? (
        <EmptyState compact icon="search" title="Nothing matches" description="Try fewer words, or show archived replies." />
      ) : (
        <Stack gap={3} as="ol" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {visible.map((reply) => {
            const index = active.findIndex((entry) => entry.id === reply.id);
            return (
              <li key={reply.id}>
                <Card>
                  <Row align="start" gap={3} nowrap>
                    {canReorder && !reply.archived && (
                      <Stack gap={1} align="center">
                        <IconButton icon="chevron-up" size="sm" label={`Move ${reply.title} up`} disabled={index === 0 || api.busy} onClick={() => move(reply, -1)} />
                        <span className="ui-muted" aria-hidden="true">{index + 1}</span>
                        <IconButton icon="chevron-down" size="sm" label={`Move ${reply.title} down`} disabled={index === active.length - 1 || api.busy} onClick={() => move(reply, 1)} />
                      </Stack>
                    )}
                    <Grow>
                      <Row align="start" gap={3}>
                        <Grow style={{ flexBasis: 260 }}>
                          <Row gap={2}>
                            <strong>{reply.title}</strong>
                            {reply.archived && <Badge>Archived</Badge>}
                            {reply.tags.map((tag) => <Badge key={tag} tone="info" icon="tag">{tag}</Badge>)}
                          </Row>
                          {reply.useWhen && <div className="ui-muted">Use when {reply.useWhen}</div>}
                          <p style={{ margin: "var(--s-2) 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{reply.body.length > 240 ? `${reply.body.slice(0, 240).trimEnd()}…` : reply.body}</p>
                          <div className="ui-muted" data-uses={reply.id}>
                            {reply.draftUses + reply.manualUses === 0
                              ? "Not used yet"
                              : <>Used in {plural(reply.draftUses, "draft", "drafts")}{reply.manualUses > 0 && <> · inserted by hand {plural(reply.manualUses, "time", "times")}</>}{reply.lastUsedAt && <> · last <RelativeTime value={reply.lastUsedAt} /></>}</>}
                          </div>
                        </Grow>
                        <Row gap={2}>
                          <Button size="sm" icon="edit" onClick={() => setEditing(reply)}>Edit</Button>
                          <DropdownMenu
                            label={`Actions for ${reply.title}`} placement="bottom-end"
                            trigger={<IconButton icon="more" label={`More actions for ${reply.title}`} />}
                            items={[
                              { label: "Duplicate", icon: "copy", onSelect: () => duplicate(reply) },
                              ...(reply.draftUses > 0 ? [{ label: "Drafts that used it", icon: "list" as const, href: `/drafting/history?item=${reply.id}` }] : []),
                              reply.archived
                                ? { label: "Bring back", icon: "undo" as const, onSelect: () => archive(reply, false) }
                                : { label: "Archive", icon: "archive" as const, onSelect: () => archive(reply, true) },
                              ...(reply.archived ? [{ type: "separator" as const }, { label: "Delete for good", icon: "trash" as const, danger: true, onSelect: () => remove(reply) }] : []),
                            ]}
                          />
                        </Row>
                      </Row>
                    </Grow>
                  </Row>
                </Card>
              </li>
            );
          })}
        </Stack>
      )}

      {editing && <ReplyEditor reply={editing === "new" ? null : editing} me={me} onClose={() => setEditing(null)} />}
    </Stack>
  );
}
