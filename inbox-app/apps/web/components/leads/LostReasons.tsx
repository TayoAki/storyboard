"use client";

import type { LostReason } from "@app/db";
import Link from "next/link";
import { useState } from "react";
import { Badge, Button, Card, Field, FormActions, Grow, InlineEdit, Input, Row, Stack } from "@/components/ui";
import { plural } from "@/components/people/format";
import { useSave } from "@/components/people/useSave";

export function LostReasons({ reasons }: { reasons: LostReason[] }) {
  const { save, busy, problem } = useSave();
  const [name, setName] = useState("");
  return (
    <Card title="Reasons" description="What you can choose from when a lead is lost.">
      <Stack gap={4}>
        <Stack gap={3} as="ul" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {reasons.map((reason) => (
            <li key={reason.id}>
              <Row gap={2}>
                <Grow style={{ flexBasis: 200 }}><InlineEdit label="Reason" value={reason.name} maxLength={60} onSave={async (next) => ((await save(`/api/leads/lost-reasons/${reason.id}`, { method: "PATCH", body: { name: next } })) ? null : "That name cannot be used. You may have it already.")} />{reason.archived && <> <Badge>Not offered</Badge></>}</Grow>
                {reason.leads > 0 ? <Link href={`/leads/list?state=lost&reason=${reason.id}`}>{plural(reason.leads, "lead")}</Link> : <span className="ui-muted">No leads</span>}
                {reason.leads === 0 ? <Button size="sm" variant="ghost" onClick={() => save(`/api/leads/lost-reasons/${reason.id}`, { method: "DELETE", done: "Reason deleted", toastErrors: true })}>Delete</Button>
                  : <Button size="sm" variant="ghost" onClick={() => save(`/api/leads/lost-reasons/${reason.id}`, { method: "PATCH", body: { archived: !reason.archived }, toastErrors: true })}>{reason.archived ? "Offer again" : "Stop offering"}</Button>}
              </Row>
            </li>
          ))}
        </Stack>
        <form onSubmit={async (event) => { event.preventDefault(); if (await save("/api/leads/lost-reasons", { body: { name }, done: "Reason added" })) setName(""); }}>
          <Stack gap={2}><Field label="Another reason" error={problem?.message}><Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></Field><FormActions><Button type="submit" size="sm" loading={busy} disabled={!name.trim()}>Add</Button></FormActions></Stack>
        </form>
      </Stack>
    </Card>
  );
}
