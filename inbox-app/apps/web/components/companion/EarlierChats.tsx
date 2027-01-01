"use client";

import { useEffect, useState } from "react";
import { apiRequest, Button, Drawer, EmptyState, Grow, IconButton, RelativeTime, Row, Skeleton, Stack, useConfirm, useToast } from "@/components/ui";

type Chat = { id: string; title: string; updatedAt: string };
/** This person's earlier chats. Nobody else in the mailbox sees them. */
export function EarlierChats({ current, onOpen, onDeleted, onClose }: { current: string; onOpen: (id: string) => void; onDeleted: (id: string) => void; onClose: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [chats, setChats] = useState<Chat[] | null>(null);
  useEffect(() => { void apiRequest<{ chats: Chat[] }>("/api/assistant/chats", { method: "GET" }).then((found) => setChats(found.ok ? found.data.chats : [])); }, []);
  return (
    <Drawer open onClose={onClose} title="Earlier chats" description="Only you can see these.">
      {!chats ? <Skeleton lines={4} /> : !chats.length ? <EmptyState compact icon="list" title="No chats yet" description="Ask something and it is kept here." /> : (
        <Stack gap={1} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {chats.map((chat) => (
            <li key={chat.id}>
              <Row gap={1} nowrap style={{ borderRadius: "var(--radius-sm)", background: chat.id === current ? "var(--panel-2)" : undefined }}>
                <Grow>
                  <Button variant="ghost" block aria-current={chat.id === current ? "true" : undefined} onClick={() => onOpen(chat.id)} style={{ justifyContent: "flex-start", textAlign: "left", height: "auto", padding: "var(--s-2)" }}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{chat.title}</span>
                      <span className="ui-muted" style={{ display: "block", fontWeight: 400 }}><RelativeTime value={chat.updatedAt} /></span>
                    </span>
                  </Button>
                </Grow>
                <IconButton size="sm" icon="trash" label={`Delete ${chat.title}`} onClick={async () => {
                  if (!(await confirm({ title: `Delete “${chat.title}”?`, message: "The chat is removed for good. What you did from it stays.", confirmLabel: "Delete", danger: true }))) return;
                  const gone = await apiRequest(`/api/assistant/chats/${chat.id}`, { method: "DELETE" });
                  if (!gone.ok) return void toast.error("It was not deleted", gone.error);
                  setChats((all) => all && all.filter((entry) => entry.id !== chat.id));
                  onDeleted(chat.id);
                }} />
              </Row>
            </li>
          ))}
        </Stack>
      )}
    </Drawer>
  );
}
