"use client";

import { Badge, Button, Card, RelativeTime, Row, Table, useApi, useConfirm, useToast, type Column } from "@/components/ui";

export type SessionRow = { id: string; device: string; method: string; current: boolean; createdAt: string; lastUsedAt: string };

const METHOD: Record<string, string> = { dev: "Development sign-in", google: "Google" };

/** Where the person is signed in, with a way to end any one session or all of them. */
export function SessionList({ sessions }: { sessions: SessionRow[] }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();

  async function revoke(session: SessionRow) {
    if (session.current && !(await confirm({ title: "Sign out of this device?", message: "You will need to sign in again here.", confirmLabel: "Sign out" }))) return;
    const result = await api.run(`/api/auth/sessions/${session.id}`, { method: "DELETE", refresh: !session.current });
    if (!result.ok) return toast.error("Could not sign that device out", result.error);
    if (session.current) window.location.assign("/login");
    else toast.success("Signed out", `${session.device} is no longer signed in.`);
  }
  async function revokeAll() {
    if (!(await confirm({ title: "Sign out everywhere?", message: "Every device, this one included, will need to sign in again.", confirmLabel: "Sign out everywhere", danger: true }))) return;
    const result = await api.run("/api/auth/sessions", { method: "DELETE", refresh: false });
    if (result.ok) window.location.assign("/login");
    else toast.error("Could not sign out everywhere", result.error);
  }

  const columns: Column<SessionRow>[] = [
    { key: "device", header: "Device", cell: (row) => <Row gap={2}><strong>{row.device}</strong>{row.current && <Badge tone="accent">This device</Badge>}</Row> },
    { key: "method", header: "Signed in with", cell: (row) => METHOD[row.method] ?? row.method },
    { key: "createdAt", header: "Signed in", nowrap: true, cell: (row) => <RelativeTime value={row.createdAt} /> },
    { key: "lastUsedAt", header: "Last used", nowrap: true, cell: (row) => <RelativeTime value={row.lastUsedAt} /> },
  ];

  return (
    <Card
      flush
      title="Signed-in devices"
      description="Each row is one browser that is signed in as you. “Last used” is updated about every ten minutes."
      actions={<Button size="sm" variant="danger" loading={api.busy} onClick={revokeAll}>Sign out everywhere</Button>}
    >
      <Table
        caption="Signed-in devices"
        columns={columns}
        rows={sessions}
        rowKey={(row) => row.id}
        rowActions={(row) => <Button size="sm" onClick={() => revoke(row)}>{row.current ? "Sign out" : "Sign out this device"}</Button>}
      />
    </Card>
  );
}
