"use client";

import { useRef, useState } from "react";
import { Avatar, Button, Card, Checkbox, EmptyState, Grow, Kbd, Row, Stack, useHotkeys } from "@/components/ui";
import { displayName, type SenderRow } from "./types";
import { UnsubscribeButton } from "./UnsubscribeLink";
import type { SenderActions } from "./useSenderActions";
import "./senders.css";

/** Senders worth a look, strongest case first, each with the reasons in plain words. One press or one key decides each. */
export function Suggestions({ senders, actions, onOpen }: { senders: SenderRow[]; actions: SenderActions; onOpen: (sender: SenderRow) => void }) {
  const [archiveOld, setArchiveOld] = useState(true);
  const [position, setPosition] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  // A decided sender leaves the list, so the same place is the next one.
  const at = Math.min(position, senders.length - 1);
  const current = senders[at];
  const move = (by: number) => {
    const next = Math.max(0, Math.min(senders.length - 1, at + by));
    setPosition(next);
    list.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };
  const ready = Boolean(current) && !actions.busy;
  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
    // The same link a click would follow, so the page opens as the person's own act.
    u: () => ready && list.current?.children[at]?.querySelector<HTMLElement>("[data-first] a, [data-first] button")?.click(),
    s: () => ready && void actions.act([current!], "block"),
    y: () => ready && void actions.act([current!], "keep"),
  }, { enabled: senders.length > 0 });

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
      <Row justify="between" gap={3}>
        <Checkbox label="When I unsubscribe, also archive what they already sent" checked={archiveOld} onChange={(event) => setArchiveOld(event.target.checked)} />
        <span className="ui-muted senders-keys"><Kbd>J</Kbd> <Kbd>K</Kbd> move · <Kbd>U</Kbd> unsubscribe · <Kbd>S</Kbd> stop seeing · <Kbd>Y</Kbd> keep</span>
      </Row>
      <ul className="senders-look" ref={list}>
        {senders.map((sender, index) => (
          <li key={sender.id} data-current={index === at || undefined} aria-current={index === at || undefined} onMouseDown={() => setPosition(index)}>
            <Card>
              <Row gap={3}>
                <Avatar name={displayName(sender)} />
                <Grow style={{ flexBasis: 240 }}>
                  <Button variant="ghost" size="sm" className="senders-name" onClick={() => onOpen(sender)}>{displayName(sender)}</Button>
                  {sender.name && <span className="ui-muted">{sender.email}</span>}
                  <div>{sender.suggestion!.reasons.join(". ")}</div>
                </Grow>
                <Row gap={2}>
                  <span data-first>
                    {sender.unsubscribeHost
                      ? <UnsubscribeButton sender={sender} actions={actions} archiveOld={archiveOld} size="sm" />
                      : <Button size="sm" variant="primary" icon="archive" loading={actions.busy} onClick={() => actions.act([sender], "block")}>Stop seeing them</Button>}
                  </span>
                  {sender.unsubscribeHost && <Button size="sm" icon="archive" loading={actions.busy} onClick={() => actions.act([sender], "block")}>Stop seeing them</Button>}
                  <Button size="sm" icon="check" loading={actions.busy} onClick={() => actions.act([sender], "keep")}>Keep</Button>
                </Row>
              </Row>
            </Card>
          </li>
        ))}
      </ul>
    </Stack>
  );
}
