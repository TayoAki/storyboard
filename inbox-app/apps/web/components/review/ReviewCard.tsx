"use client";

import type { ReviewItem } from "@app/db";
import Link from "next/link";
import { Badge, Button, Card, Checkbox, DateTime, Grow, LinkButton, Row, Stack } from "@/components/ui";
import { FilledNote } from "@/components/activity/FilledNote";
import { actionText, editableFill, howDecided, isEditable } from "@/components/activity/shared";
import { describePlan } from "@/components/scheduled/text";
import { previewOf, SendPreview, type Edit } from "./preview";

type Props = {
  item: ReviewItem;
  from: string;
  edit?: Edit;
  active: boolean;
  selected: boolean;
  busy: boolean;
  onFocus: () => void;
  onSelect: (selected: boolean) => void;
  onApprove: () => void;
  onReject: () => void;
  onEdit: () => void;
};

/** One action waiting for approval: what it is, why it stopped here, and exactly what approving will do. */
export function ReviewCard({ item, from, edit, active, selected, busy, onFocus, onSelect, onApprove, onReject, onEdit }: Props) {
  const preview = previewOf(item, edit);
  const isToolCall = item.type === "call_tool";
  const editable = isEditable(item);
  const field = editableFill(item);
  const shown = edit?.value !== undefined && field ? { ...item, params: { ...item.params, [field.param]: edit.value } } : item;
  return (
    <div className="act-review-card" data-active={active} data-review-id={item.id} onClick={onFocus} onFocusCapture={onFocus}>
      <Card tone={preview.kind === "send" ? "warn" : undefined}>
        <Stack gap={3}>
          <Row align="start" gap={3}>
            <Checkbox label={<span className="ui-sr-only">Select: {actionText(item)} for “{item.subject}”</span>} checked={selected}
              onChange={(event) => onSelect(event.target.checked)}
            />
            <Grow style={{ flexBasis: 240 }}>
              <strong>{actionText(shown)}</strong>{" "}
              {preview.kind === "send" && (
                <Badge tone="warn" icon="send">
                  Sends email
                </Badge>
              )}
              {edit && <Badge tone="info" icon="edit">Edited</Badge>}
              <div className="ui-muted">
                For <Link href={`/activity/${item.decision_id}`}>“{item.subject || "(no subject)"}”</Link> from {item.from_email} · <DateTime value={item.created_at} />
              </div>
              <div className="ui-muted">
                Asked for by: {item.proposed_by ? `another AI tool, with the key “${item.proposed_by}”` : `${howDecided(item)}. ${item.reason}`}
              </div>
              {item.other_rules.length > 0 && <div className="ui-muted">Also matched: {item.other_rules.map((name) => `“${name}”`).join(", ")}. Their actions are decided separately.</div>}
              {item.delay_minutes > 0 && <div><Badge tone="info" icon="clock">{describePlan(item.delay_minutes, item.cancel_if)}, counted from your approval</Badge></div>}
            </Grow>
            <Badge tone="warn" icon="clock">
              {item.policy_reason}
            </Badge>
          </Row>
          <FilledNote filled={item.filled} />
          <SendPreview preview={preview} from={from} edited={!!edit} />
          {isToolCall && <div className="ui-muted">This sends data to another service, and what happens there cannot be undone here. Read exactly what would be sent before you decide.</div>}
          {preview.kind === "none" && !isToolCall && <div className="ui-muted">Changes only this email in your mailbox. You can undo it afterwards from Activity.</div>}
          <Row gap={2}>
            {isToolCall ? (
              <LinkButton variant="primary" size="sm" href="/tools/approvals">Read and decide</LinkButton>
            ) : (
              <Button variant="primary" size="sm" icon="check" disabled={busy} onClick={onApprove}>
                {preview.kind === "send" ? "Approve…" : "Approve"}
              </Button>
            )}
            <Button variant="danger" size="sm" disabled={busy} onClick={onReject}>
              Reject
            </Button>
            {editable && (
              <Button size="sm" icon="edit" disabled={busy} onClick={onEdit}>
                {field ? "Change" : "Edit text"}
              </Button>
            )}
          </Row>
        </Stack>
      </Card>
    </div>
  );
}
