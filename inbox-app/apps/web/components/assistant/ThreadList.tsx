"use client";

import type { AssistantThreadRow } from "@app/db";
import { useState } from "react";
import { Button, Dialog, DropdownMenu, EmptyState, Field, Grow, IconButton, Input, RelativeTime, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";

/** Past conversations, newest first, each with rename and delete. */
export function ThreadList(props: {
  threads: AssistantThreadRow[];
  selected: string | null;
  onSelect: (id: string) => void;
  onRenamed: (id: string, title: string) => void;
  onDeleted: (id: string) => void;
}) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const [renaming, setRenaming] = useState<AssistantThreadRow | null>(null);
  const [title, setTitle] = useState("");

  async function rename() {
    if (!renaming || !title.trim()) return;
    const result = await api.run(`/api/assistant/threads/${renaming.id}`, { method: "PATCH", body: { title: title.trim() }, refresh: false });
    if (!result.ok) return;
    props.onRenamed(renaming.id, title.trim());
    setRenaming(null);
  }

  async function remove(thread: AssistantThreadRow) {
    if (!(await confirm({ title: `Delete “${thread.title}”?`, message: "The conversation is removed for good. Rules you created from it stay.", confirmLabel: "Delete", danger: true }))) return;
    const result = await api.run(`/api/assistant/threads/${thread.id}`, { method: "DELETE", refresh: false });
    if (!result.ok) return toast.error("Could not delete the conversation", result.error);
    props.onDeleted(thread.id);
    toast.success("Conversation deleted");
  }

  if (props.threads.length === 0) return <EmptyState compact icon="list" title="No conversations yet" description="Ask something and it is kept here." />;

  return (
    <>
      <Stack gap={1} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Conversations">
        {props.threads.map((thread) => {
          const current = thread.id === props.selected;
          return (
            <li key={thread.id}>
              <Row gap={1} nowrap style={{ borderRadius: "var(--radius-sm)", background: current ? "var(--panel-2)" : undefined }}>
                <Grow>
                  <Button variant="ghost" block aria-current={current ? "true" : undefined} onClick={() => props.onSelect(thread.id)} style={{ justifyContent: "flex-start", textAlign: "left", height: "auto", padding: "var(--s-2)" }}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: current ? 700 : 500 }}>{thread.title}</span>
                      <span className="ui-muted" style={{ display: "block", fontWeight: 400 }}><RelativeTime value={thread.updated_at} /></span>
                    </span>
                  </Button>
                </Grow>
                <DropdownMenu
                  label={`Options for ${thread.title}`}
                  trigger={<IconButton icon="more" label={`Options for ${thread.title}`} size="sm" />}
                  items={[
                    { label: "Rename", icon: "edit", onSelect: () => { setTitle(thread.title); setRenaming(thread); } },
                    { label: "Delete", icon: "trash", danger: true, onSelect: () => void remove(thread) },
                  ]}
                />
              </Row>
            </li>
          );
        })}
      </Stack>

      <Dialog
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title="Rename conversation"
        size="sm"
        footer={<><Button onClick={() => setRenaming(null)}>Cancel</Button><Button variant="primary" loading={api.busy} disabled={!title.trim()} onClick={rename}>Save</Button></>}
      >
        <form onSubmit={(event) => { event.preventDefault(); void rename(); }}>
          <Field label="Name" error={api.error}>
            <Input value={title} maxLength={80} data-autofocus onChange={(event) => setTitle(event.target.value)} />
          </Field>
        </form>
      </Dialog>
    </>
  );
}
