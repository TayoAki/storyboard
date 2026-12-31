"use client";

import { useState } from "react";
import { Button, Card, DateTime, EmptyState, Field, Grow, Input, Row, Stack, Table, useApi, useToast } from "@/components/ui";

type Allowed = { id: string; email: string; source: "correction" | "added"; createdAt: Date | string };

/** Senders the filter never judges: add one, or let one be judged again. */
export function AllowedList({ allowed }: { allowed: Allowed[] }) {
  const api = useApi();
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Stack gap={4}>
      <Card>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const result = await api.run<{ added: boolean }>("/api/cold-email/allowed", { body: { email } });
            if (!result.ok) return setError(result.error);
            setError(null);
            toast.success(result.data.added ? `${email.trim()} will never be judged` : `${email.trim()} was already on the list`);
            setEmail("");
          }}
        >
          <Row gap={2} align="end">
            <Grow style={{ flexBasis: 220 }}>
              <Field label="Never judge mail from" error={error ?? undefined}><Input type="email" inputMode="email" autoComplete="off" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" /></Field>
            </Grow>
            <Button type="submit" variant="primary" loading={api.busy}>Add</Button>
          </Row>
        </form>
      </Card>
      <Card flush title="Never judged">
        <Table
          caption="Senders that are never judged"
          rows={allowed}
          rowKey={(row) => row.id}
          columns={[
            { key: "email", header: "Sender", sortable: true, cell: (row) => <strong style={{ display: "block", minWidth: 150, overflowWrap: "anywhere" }}>{row.email}</strong> },
            { key: "source", header: "Why", cell: (row) => <div style={{ minWidth: 130 }}>{row.source === "correction" ? "You said an email was not cold" : "You added them"}</div> },
            { key: "createdAt", header: "Since", sortable: true, nowrap: true, cell: (row) => <DateTime value={row.createdAt} dateOnly /> },
          ]}
          rowActions={(row) => (
            <Button
              size="sm"
              onClick={async () => {
                const result = await api.run(`/api/cold-email/allowed/${row.id}`, { method: "DELETE" });
                if (result.ok) toast.success(`Mail from ${row.email} will be judged again`);
                else toast.error("Could not remove them", result.error);
              }}
            >
              Judge again
            </Button>
          )}
          empty={<EmptyState compact icon="shield" title="Nobody yet" description="Senders land here when you press “Not cold” on a result. People you have written to, kept or categorised are never judged anyway." />}
        />
      </Card>
    </Stack>
  );
}
