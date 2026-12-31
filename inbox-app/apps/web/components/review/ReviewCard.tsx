"use client";

import type { ReviewItem } from "@app/db";
import Link from "next/link";
import { Badge, Button, Card, Checkbox, DateTime, Grow, Row, Stack } from "@/components/ui";
import { actionText, EDITABLE_FIELDS, howDecided } from "@/components/activity/shared";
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
  const editable = (EDITABLE_FIELDS[item.type] ?? []).length > 0;
  return (
    <div className="act-review-card" data-active={active} data-review-id={item.id} onClick={onFocus} onFocusCapture={onFocus}>
      <Card tone={preview.kind === "send" ? "warn" : undefined}>
        <Stack gap={3}>
          <Row align="start" gap={3}>
            <Checkbox label={<span className="ui-sr-only">Select: {actionText(item)} for “{item.subject}”</span>} checked={selected}
              onChange={(event) => {
                // Let go of focus after a click, so the keyboard shortcuts keep working.
                if ((event.nativeEvent as MouseEvent).detail > 0) event.target.blur();
                onSelect(event.target.checked);
              }}
            />
            <Grow style={{ flexBasis: 240 }}>
              <strong>{actionText(item)}</strong>{" "}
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
                {howDecided(item)}. {item.reason}
              </div>
            </Grow>
            <Badge tone="warn" icon="clock">
              {item.policy_reason}
            </Badge>
          </Row>
          <SendPreview preview={preview} from={from} edited={!!edit} />
          {preview.kind === "none" && <div className="ui-muted">Changes only this email in your mailbox. You can undo it afterwards from Activity.</div>}
          <Row gap={2}>
            <Button variant="primary" size="sm" icon="check" disabled={busy} onClick={onApprove}>
              {preview.kind === "send" ? "Approve…" : "Approve"}
            </Button>
            <Button variant="danger" size="sm" disabled={busy} onClick={onReject}>
              Reject
            </Button>
            {editable && (
              <Button size="sm" icon="edit" disabled={busy} onClick={onEdit}>
                Edit text
              </Button>
            )}
          </Row>
        </Stack>
      </Card>
    </div>
  );
}
