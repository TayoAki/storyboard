"use client";

import { Button, Dialog, Icon, Row, Stack } from "@/components/ui";
import type { PreSendCheck } from "./checks";

/**
 * Shown when an email trips a pre-send check. Blocking checks can only be
 * closed; the others need "Send anyway". Focus starts on "Go back", so
 * pressing Enter out of habit does not send.
 */
export function ChecksDialog({ checks, sendLabel, onCancel, onConfirm }: { checks: PreSendCheck[] | null; sendLabel: string; onCancel: () => void; onConfirm: () => void }) {
  const list = checks ?? [];
  const blocked = list.some((check) => check.severity === "block");
  return (
    <Dialog
      open={checks !== null}
      onClose={onCancel}
      title={blocked ? "This cannot be sent yet" : "Before you send"}
      description={blocked ? undefined : list.length === 1 ? "One thing to look at first." : `${list.length} things to look at first.`}
      size="sm"
      footer={
        <>
          <Button onClick={onCancel} data-autofocus>{blocked ? "OK" : "Go back"}</Button>
          {!blocked && <Button variant="primary" icon="send" onClick={onConfirm}>{sendLabel}</Button>}
        </>
      }
    >
      <Stack gap={3} as="ul" style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {list.map((check) => (
          <li key={check.code} data-check={check.code}>
            <Row gap={2} align="start" nowrap>
              <span style={{ color: check.severity === "block" ? "var(--bad)" : "var(--warn)", flex: "none", marginTop: 2 }}><Icon name={check.severity === "block" ? "x-circle" : "alert"} size={16} /></span>
              <div>
                <strong>{check.title}</strong>
                <div className="ui-muted">{check.detail}</div>
              </div>
            </Row>
          </li>
        ))}
      </Stack>
    </Dialog>
  );
}
