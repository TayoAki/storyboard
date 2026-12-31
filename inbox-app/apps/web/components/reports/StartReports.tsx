"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, RadioGroup, Row, Stack, useApi, useToast } from "@/components/ui";

const BACK = [
  { value: "3m", label: "Three months", hint: "Enough for the last weeks and months." }, { value: "12m", label: "One year", hint: "Needed to compare months." },
  { value: "36m", label: "Three years" }, { value: "all", label: "Everything", hint: "Can take hours in a large mailbox. You can stop and carry on at any time." },
];

/** Turns reports on. Nothing is read or kept before this. */
export function StartReports({ sandbox }: { sandbox: boolean }) {
  const [back, setBack] = useState("12m");
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const start = async () => {
    const result = await api.run("/api/reports/scan", { body: { action: "start", back } });
    if (result.ok) { toast.success("Reading your mail", "Figures appear as it goes on."); router.push("/reports"); }
  };
  return (
    <Stack gap={5}>
      <Card title="Turn on email reports" description="The app reads your past mail once and then keeps up by itself.">
        <Stack gap={4}>
          <Alert tone="info" title="What it keeps">
            For each email: when it was sent, who it was from or to, its size, how many files it had, and what kind of mail it was. Never the subject or the text. You can switch reports off and delete all of it at any time. Nothing in your mailbox is changed.
          </Alert>
          <RadioGroup label="How far back to read" name="back" value={back} onChange={setBack} options={BACK} />
          {api.error && <Alert tone="bad" title="That did not work">{api.error}</Alert>}
          <Row><Button variant="primary" icon="chart" loading={api.busy} onClick={start}>Read my mail</Button></Row>
        </Stack>
      </Card>
      {sandbox && (
        <Card title="Try it with sample data" description="Adds about seven months of made-up mail to this sandbox mailbox and turns reports on.">
          <SampleButton present={false} />
        </Card>
      )}
    </Stack>
  );
}

export function SampleButton({ present }: { present: boolean }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const run = async () => {
    const result = await api.run<{ messages?: number }>("/api/reports/sample", { method: present ? "DELETE" : "POST" });
    if (!result.ok) return void toast.error("That did not work", result.error);
    toast.success(present ? "Sample data removed" : "Sample data added", present ? undefined : `${result.data.messages} emails. They are being read now.`);
    if (!present) router.push("/reports");
  };
  return <Row><Button icon={present ? "trash" : "flask"} loading={api.busy} onClick={run}>{present ? "Remove sample data" : "Fill with sample data"}</Button></Row>;
}
