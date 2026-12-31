"use client";

import type { SharedRule } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, DateTime, Dialog, Field, Grow, Input, Row, Stack, useApi, useConfirm, useDisclosure, useToast } from "@/components/ui";

function LockButton({ rule }: { rule: SharedRule }) {
  const dialog = useDisclosure();
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const url = `/api/team/rule-locks/${encodeURIComponent(rule.id)}`;
  if (rule.locked) {
    return <Button size="sm" loading={api.busy} onClick={async () => {
      if (!(await confirm({ title: `Unlock “${rule.name}”?`, message: "Members who may change rules can then change it or switch it off.", confirmLabel: "Unlock" }))) return;
      const result = await api.run(url, { method: "DELETE" });
      if (!result.ok) toast.error("Still locked", result.error);
    }}>Unlock</Button>;
  }
  if (rule.managed) return <span className="ui-muted">Kept by the app</span>;
  return (
    <>
      <Button size="sm" icon="lock" onClick={dialog.onOpen}>Lock</Button>
      <Dialog open={dialog.open} onClose={dialog.onClose} title={`Lock “${rule.name}”?`} description="Only the owner and admins can then change it, switch it off, delete it, or reorder rules."
        footer={<><Button onClick={dialog.onClose}>Cancel</Button><Button variant="primary" loading={api.busy} onClick={async () => {
          const result = await api.run(url, { method: "PUT", body: { reason } });
          if (result.ok) { dialog.onClose(); toast.success("Rule locked"); } else toast.error("Not locked", result.error);
        }}>Lock</Button></>}>
        <Field label="Why" optional hint="Shown to the team."><Input value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} data-autofocus /></Field>
      </Dialog>
    </>
  );
}

export function RuleLocks({ rules, canLock }: { rules: SharedRule[]; canLock: boolean }) {
  return (
    <Stack gap={3}>
      {rules.map((rule) => (
        <Card key={rule.id}>
          <Row align="start" gap={3}>
            <Grow style={{ flexBasis: 240 }}>
              <Row gap={2}><Link href={`/rules/${encodeURIComponent(rule.id)}`} style={{ fontWeight: 600, overflowWrap: "anywhere" }}>{rule.name}</Link>{rule.locked && <Badge tone="warn" icon="lock">Locked</Badge>}{!rule.enabled && <Badge>Off</Badge>}{rule.inSet && <Badge icon="grid">In “{rule.inSet}”</Badge>}</Row>
              {rule.locked && <div className="ui-muted" style={{ overflowWrap: "anywhere" }}>{rule.lockedBy ? `By ${rule.lockedBy}` : "Locked"} on <DateTime value={rule.lockedAt!} dateOnly />{rule.reason ? `. ${rule.reason}` : ""}</div>}
            </Grow>
            {canLock && <LockButton rule={rule} />}
          </Row>
        </Card>
      ))}
    </Stack>
  );
}
