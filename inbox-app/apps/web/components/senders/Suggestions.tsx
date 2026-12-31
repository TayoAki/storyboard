"use client";

import { Avatar, Button, Card, EmptyState, Grow, Row, Stack } from "@/components/ui";
import { displayName, type SenderRow } from "./types";
import type { SenderActions } from "./useSenderActions";

/** Senders worth a look, strongest case first, each with the reasons in plain words. */
export function Suggestions({ senders, actions, onUnsubscribe, onOpen }: { senders: SenderRow[]; actions: SenderActions; onUnsubscribe: (sender: SenderRow) => void; onOpen: (sender: SenderRow) => void }) {
  if (senders.length === 0) {
    return (
      <EmptyState
        icon="check-circle"
        title="Nothing needs a look"
        description="When someone writes often and their emails mostly get archived, they will show up here with the reason."
      />
    );
  }
  return (
    <Stack gap={3}>
      {senders.map((sender) => (
        <Card key={sender.id}>
          <Row align="start" gap={3}>
            <Avatar name={displayName(sender)} />
            <Grow style={{ flexBasis: 240 }}>
              <strong style={{ overflowWrap: "anywhere" }}>{displayName(sender)}</strong>
              {sender.name && <div className="ui-muted">{sender.email}</div>}
              <ul style={{ margin: "var(--s-2) 0 0", paddingLeft: "var(--s-4)" }}>
                {sender.suggestion!.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </Grow>
            <Row gap={2}>
              <Button size="sm" variant="primary" onClick={() => onUnsubscribe(sender)}>
                Unsubscribe
              </Button>
              <Button size="sm" icon="archive" loading={actions.busy} onClick={() => actions.act([sender], "block")}>
                Stop seeing them
              </Button>
              <Button size="sm" icon="check" loading={actions.busy} onClick={() => actions.act([sender], "keep")}>
                Keep
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onOpen(sender)}>
                Details
              </Button>
            </Row>
          </Row>
        </Card>
      ))}
    </Stack>
  );
}
