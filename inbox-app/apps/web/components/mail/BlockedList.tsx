"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button, Card, EmptyState, Field, Input, Row, Stack } from "@/components/ui";
import { IfMay } from "./Rights";
import { useSave } from "./useSave";
import "./mail.css";

export type BlockedRow = { id: string; email: string; name: string | null; since: string | null; caught: number; last: { decisionId: string; subject: string; when: string } | null };

/** Everyone who is blocked, what that has caught, and a box to block one more. */
export function BlockedList({ rows }: { rows: BlockedRow[] }) {
  const [email, setEmail] = useState("");
  const adding = useSave();
  const removing = useSave();
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (await adding.save("/api/mail/blocked", { body: { email } }, { done: `${email.trim()} is blocked` })) setEmail("");
  };
  return (
    <Stack gap={5}>
      <IfMay need="act"><Card>
        <form onSubmit={(event) => void add(event)}>
          <Row gap={3} align="end">
            <div style={{ flex: "1 1 260px" }}><Field label="Block an address" error={adding.problem ?? undefined}><Input type="email" value={email} required placeholder="someone@example.com" onChange={(event) => setEmail(event.target.value)} /></Field></div>
            <Button type="submit" icon="shield" loading={adding.busy} disabled={!email.trim()}>Block</Button>
          </Row>
        </form>
      </Card></IfMay>
      {removing.problem && <p className="ui-error" role="alert">{removing.problem}</p>}
      {rows.length === 0 ? <EmptyState icon="shield" title="Nobody is blocked" description="Block a sender here, on the Senders screen, or from the menu of an email." /> : (
        <Card flush title={`${rows.length} blocked`}>
          <ul className="mail-results">
            {rows.map((row) => (
              <li key={row.id} style={{ flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 240px", minWidth: 0, overflowWrap: "anywhere" }}>
                  <Link href={`/mail/search?from=${encodeURIComponent(row.email)}`}>{row.name ? `${row.name} (${row.email})` : row.email}</Link>
                  <div className="ui-muted">{row.since ? `Since ${row.since} · ` : ""}{row.caught === 0 ? "nothing caught yet" : `${row.caught} ${row.caught === 1 ? "email" : "emails"} caught`}{row.last && <> · last: <Link href={`/activity/${encodeURIComponent(row.last.decisionId)}`}>{row.last.subject || "(no subject)"}</Link>, {row.last.when}</>}</div>
                </div>
                <IfMay need="act"><Button size="sm" disabled={removing.busy} onClick={() => void removing.save("/api/senders/actions", { body: { ids: [row.id], action: "unblock" } }, { done: `${row.email} is not blocked any more`, note: "Emails that were archived stay where they are." })}>Unblock</Button></IfMay>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Stack>
  );
}
