"use client";

import type { HistoryItem } from "@app/db";
import { DeliveryBadge } from "@/components/channels/status";
import { Button, Card, DateTime, Grow, Icon, Row, Stack, useApi, useToast } from "@/components/ui";

const ICON = { rule: "filter", review: "check-circle", reminder: "clock", test: "send" } as const;

/** Notifications with what became of each. One that still waits can be dropped. */
export function NotificationList({ items, showChannel = true }: { items: HistoryItem[]; showChannel?: boolean }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Card flush>
      <ul style={{ margin: 0, padding: 0 }}>
        {items.map((item, index) => (
          <li key={item.id} style={{ listStyle: "none", padding: "var(--s-3) var(--s-4)", borderTop: index ? "1px solid var(--line)" : undefined }}>
            <Row align="start" gap={3}>
              <Icon name={ICON[item.kind]} />
              <Grow style={{ flexBasis: 220 }}>
                <Stack gap={1}>
                  <strong>{item.content.subject || item.content.title}</strong>
                  <span className="ui-muted">{item.content.title}{item.content.from ? ` · ${item.content.from}` : ""}</span>
                  <span className="ui-muted">
                    {showChannel && `${item.channelName} · `}<DateTime value={item.createdAt} />
                    {item.status === "queued" && <> · {item.holdReason ?? "due"}, <DateTime value={item.sendAfter} /></>}
                    {item.status === "sent" && (item.messageItems ?? 1) > 1 && ` · together with ${item.messageItems! - 1} more`}
                    {item.status === "cancelled" && item.holdReason && ` · ${item.holdReason}`}
                  </span>
                  {item.error && <span className="ui-muted">{item.error}</span>}
                </Stack>
              </Grow>
              <Row gap={2}>
                <DeliveryBadge status={item.status} />
                {item.status === "queued" && (
                  <Button size="sm" disabled={api.busy} onClick={async () => {
                    const result = await api.run(`/api/notifications/${item.id}/cancel`);
                    if (!result.ok) toast.error("Could not drop it", result.error);
                  }}>Do not send</Button>
                )}
              </Row>
            </Row>
          </li>
        ))}
      </ul>
    </Card>
  );
}
