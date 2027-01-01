"use client";

import { unsubscribeHost } from "@app/core";
import { useEffect, useState } from "react";
import { Button, Checkbox, Dialog, Grow, LinkButton, Row, Stack } from "@/components/ui";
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

/**
 * Unsubscribing in one press: the person's own click opens the sender's page
 * in a new tab, and the sender is marked done here.
 */
export function UnsubscribeButton({ sender, actions, archiveOld, onDone, size, variant = "primary" }: { sender: SenderRow; actions: SenderActions; archiveOld: boolean; onDone?: () => void; size?: "sm" | "md"; variant?: "primary" | "secondary" }) {
  const host = unsubscribeHost(sender.unsubscribeUrl);
  if (!host || !sender.unsubscribeUrl) return null;
  return (
    <LinkButton
      href={sender.unsubscribeUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" variant={variant} iconEnd="external" size={size} data-do="unsubscribe" title={`Opens ${host} in a new tab`}
      onClick={() => void actions.unsubscribed(sender, archiveOld).then((ok) => ok && onDone?.())}
    >
      Unsubscribe
    </LinkButton>
  );
}

/** Unsubscribe from one sender or several: open each link yourself, then mark them done. */
export function UnsubscribeDialog({ senders, onClose, actions, archiveOld: initial = true }: { senders: SenderRow[]; /** `done`: they were dealt with. */ onClose: (done: boolean) => void; actions: SenderActions; archiveOld?: boolean }) {
  const open = senders.length > 0;
  const [archiveOld, setArchiveOld] = useState(initial);
  useEffect(() => { if (open) setArchiveOld(initial); }, [open, initial]);
  const only = senders.length === 1 && unsubscribeHost(senders[0]!.unsubscribeUrl) ? senders[0]! : null;
  const withLink = senders.filter((sender) => unsubscribeHost(sender.unsubscribeUrl));
  const finish = async (alsoBlock: boolean) => {
    const ok = await actions.act(senders, "unsubscribe");
    if (ok && alsoBlock) await actions.act(senders, "block");
    if (ok && archiveOld) await actions.archive(senders, { ask: false });
    if (ok) onClose(true);
  };
  return (
    <Dialog
      open={open}
      onClose={() => onClose(false)}
      size="lg"
      title={senders.length === 1 ? `Unsubscribe from ${displayName(senders[0]!)}` : `Unsubscribe from ${senders.length} senders`}
      description={only ? `Opens ${unsubscribeHost(only.unsubscribeUrl)} in a new tab, where you finish it, and marks the sender as done here.` : "Open each link yourself. This app never opens them for you, so an email can never make it visit a page."}
      footer={
        <>
          <Button onClick={() => onClose(false)}>Cancel</Button>
          {only ? <UnsubscribeButton sender={only} actions={actions} archiveOld={archiveOld} onDone={() => onClose(true)} /> : <>
          <Button loading={actions.busy} onClick={() => finish(true)}>
            Mark unsubscribed and stop seeing them
          </Button>
          <Button variant="primary" loading={actions.busy} onClick={() => finish(false)} data-autofocus>
            Mark as unsubscribed
          </Button>
          </>}
        </>
      }
    >
      <Stack gap={3}>
        <Checkbox label="Also archive what they already sent" checked={archiveOld} onChange={(event) => setArchiveOld(event.target.checked)} />
        {!only && <>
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
        </>}
      </Stack>
    </Dialog>
  );
}
