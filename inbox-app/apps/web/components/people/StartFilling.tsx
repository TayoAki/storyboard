"use client";

import type { PeopleScan } from "@app/db";
import { useState } from "react";
import { AutoRefresh } from "@/components/Buttons";
import { Alert, Button, Card, Field, ProgressBar, Row, Select, Stack } from "@/components/ui";
import { dayTime, plural } from "./format";
import { useSave } from "./useSave";

/** Read the mail that is already there for people, and say how that went last time. */
export function ReadMailbox({ scan, tz, sandbox, bare }: { scan: PeopleScan | null; tz: string; /** Offer made-up data. */ sandbox?: boolean; bare?: boolean }) {
  const { save, busy } = useSave();
  const [cap, setCap] = useState("1000");
  const running = scan && (scan.status === "queued" || scan.status === "scanning");
  const inside = (
    <Stack gap={3}>
      {running && <><AutoRefresh seconds={2} /><ProgressBar label={scan.status === "queued" ? "Waiting to start" : `${plural(scan.threads, "conversation")} read`} value={scan.status === "queued" ? undefined : scan.threads} max={scan.cap} /></>}
      {scan?.status === "failed" && <Alert tone="bad" title="The mailbox could not be read">{scan.error}</Alert>}
      {scan?.status === "done" && <p className="ui-muted" style={{ margin: 0 }}>Last read {dayTime(scan.finishedAt, tz)}: {plural(scan.threads, "conversation")}, {plural(scan.emails, "email")}.{scan.truncated ? " There is older mail that was not read." : ""}</p>}
      {!running && (
        <Row gap={2} align="end">
          <Field label="How far back"><Select value={cap} onChange={(event) => setCap(event.target.value)} options={[{ value: "300", label: "Newest 300 conversations" }, { value: "1000", label: "Newest 1,000 conversations" }, { value: "5000", label: "Newest 5,000 conversations" }]} /></Field>
          <Button variant={scan ? "secondary" : "primary"} icon="refresh" loading={busy} onClick={() => save("/api/people/scan", { body: { cap: Number(cap) }, toastErrors: true })}>{scan ? "Read again" : "Read my mailbox"}</Button>
          {sandbox && <SampleButton />}
        </Row>
      )}
    </Stack>
  );
  return bare ? inside : <Card title="People from your mail" description="Looks at who you wrote with and when. It reads, and changes nothing in your mailbox.">{inside}</Card>;
}

/** Sandbox mailboxes only. */
export function SampleButton() {
  const { save, busy } = useSave();
  return <Button icon="flask" loading={busy} onClick={() => save<{ people: number; leads: number }>("/api/people/sample", { done: (data) => `Added ${data.people} people and ${data.leads} leads`, toastErrors: true })}>Fill with sample data</Button>;
}
