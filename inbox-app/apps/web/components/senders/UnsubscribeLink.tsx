"use client";

import { unsubscribeHost } from "@app/core";
import { Button, Dialog, Grow, LinkButton, Row, Stack } from "@/components/ui";
import { displayName, type SenderRow } from "./types";
import type { SenderActions } from "./useSenderActions";

/**
 * The link to a sender's unsubscribe page. The app never opens it: the user
 * does, in a new tab that is told nothing about this app (no opener, no
 * referrer). The destination is always spelled out, and the link is checked
 * again here before it is drawn.
 */
export function UnsubscribeLink({ sender, onOpened, size }: { sender: Pick<SenderRow, "unsubscribeUrl">; onOpened?: () => void; size?: "sm" | "md" }) {
  const host = unsubscribeHost(sender.unsubscribeUrl);
  if (!host || !sender.unsubscribeUrl) return <span className="ui-muted">No unsubscribe link was found in their emails.</span>;
  return (
    <Row gap={2}>
      <LinkButton href={sender.unsubscribeUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" iconEnd="external" size={size} onClick={onOpened}>
        Open unsubscribe page
      </LinkButton>
      <span className="ui-muted">
        Goes to <strong style={{ overflowWrap: "anywhere" }}>{host}</strong>
      </span>
    </Row>
  );
}

/** Unsubscribe from one sender or several: open each link yourself, then mark them done. */
export function UnsubscribeDialog({ senders, onClose, actions }: { senders: SenderRow[]; onClose: () => void; actions: SenderActions }) {
  const open = senders.length > 0;
  const withLink = senders.filter((sender) => unsubscribeHost(sender.unsubscribeUrl));
  const finish = async (alsoBlock: boolean) => {
    const ok = await actions.act(senders, "unsubscribe");
    if (ok && alsoBlock) await actions.act(senders, "block");
    if (ok) onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={senders.length === 1 ? `Unsubscribe from ${displayName(senders[0]!)}` : `Unsubscribe from ${senders.length} senders`}
      description="Open each link yourself. This app never opens them for you, so an email can never make it visit a page."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button loading={actions.busy} onClick={() => finish(true)}>
            Mark unsubscribed and stop seeing them
          </Button>
          <Button variant="primary" loading={actions.busy} onClick={() => finish(false)} data-autofocus>
            Mark as unsubscribed
          </Button>
        </>
      }
    >
      <Stack gap={3}>
        {senders.map((sender) => (
          <Row key={sender.id} align="start" gap={3}>
            <Grow style={{ flexBasis: 200 }}>
              <strong>{displayName(sender)}</strong>
              {sender.name && <div className="ui-muted">{sender.email}</div>}
            </Grow>
            <UnsubscribeLink sender={sender} size="sm" />
          </Row>
        ))}
        {withLink.length < senders.length && (
          <p className="ui-muted" style={{ margin: 0 }}>
            Some of these senders have no link. “Stop seeing them” archives their new emails from now on, with or without one.
          </p>
        )}
      </Stack>
    </Dialog>
  );
}
