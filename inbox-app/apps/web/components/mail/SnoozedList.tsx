"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiRequest, Badge, Button, Card, Row, useToast } from "@/components/ui";
import { IfMay } from "./Rights";
import { SnoozeDialog } from "./SnoozeDialog";
import { threadHref } from "./types";
import "./mail.css";

export type SnoozedRow = { id: string; threadId: string; subject: string; who: string; when: string; snoozeFailed: boolean };

/** Conversations put aside, soonest first, with another time or an early return for each. */
export function SnoozedList({ rows }: { rows: SnoozedRow[] }) {
  const router = useRouter();
  const toast = useToast();
  const [moving, setMoving] = useState<SnoozedRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const back = async (row: SnoozedRow) => {
    setBusy(row.id);
    const result = await apiRequest(`/api/mail/snoozes/${encodeURIComponent(row.id)}`, { method: "DELETE" });
    setBusy(null);
    if (!result.ok) toast.error("Could not bring it back", result.error);
    else toast.success("On its way back to the inbox", row.subject || undefined);
    router.refresh();
  };
  return (
    <Card flush title={`${rows.length} ${rows.length === 1 ? "conversation is" : "conversations are"} waiting`}>
      <ul className="mail-results">
        {rows.map((row) => (
          <li key={row.id} style={{ flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 240px", minWidth: 0, overflowWrap: "anywhere" }}>
              <Link href={threadHref(row.threadId)}>{row.subject || "(no subject)"}</Link>
              <div className="ui-muted">{row.who ? `${row.who} · ` : ""}back {row.when}</div>
              {row.snoozeFailed && <Badge tone="bad" icon="alert">Could not be taken out of the inbox. It is still there.</Badge>}
            </div>
            <IfMay need="act"><Row gap={2}>
              <Button size="sm" icon="clock" onClick={() => setMoving(row)}>Another time</Button>
              <Button size="sm" icon="inbox" loading={busy === row.id} onClick={() => void back(row)}>Bring back now</Button>
            </Row></IfMay>
          </li>
        ))}
      </ul>
      <SnoozeDialog open={moving !== null} onClose={() => setMoving(null)} targets={{ snoozeId: moving?.id ?? "", subject: moving?.subject ?? "" }} onDone={() => router.refresh()} />
    </Card>
  );
}
