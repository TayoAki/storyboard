"use client";

import type { AppWay } from "@app/core";
import type { AppBack, Connection } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Row, SearchInput, Select, Stack, Switch, useApi, useConfirm, useToast, type ButtonSize, type ButtonVariant } from "@/components/ui";

/** Goes to the service's sign-in, or connects at once when there is none. */
export function ConnectApp({ slug, name, way, again, back, size = "sm", variant = "primary", children }: { slug: string; name: string; way: AppWay; again?: string; /** The screen to come back to. Otherwise the app's own. */ back?: AppBack; size?: ButtonSize; variant?: ButtonVariant; children?: string }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  return (
    <Button size={size} variant={variant} loading={api.busy || leaving} aria-label={children ? undefined : `Connect ${name}`} onClick={async () => {
      const result = await api.run<{ url?: string; connectionId?: string }>(`/api/apps/${encodeURIComponent(slug)}/connect`, { body: { ...(again ? { again } : {}), ...(back ? { back } : {}) }, refresh: false });
      if (!result.ok) return void toast.error(`${name} was not connected`, result.error);
      if (result.data.url) {
        setLeaving(true);
        window.location.assign(result.data.url);
      } else router.push(`/apps/${encodeURIComponent(slug)}?account=${encodeURIComponent(result.data.connectionId ?? "")}`);
    }}>{children ?? (way === "key" ? "Connect with a key" : "Connect")}</Button>
  );
}

/** Words and a kind, kept in the address so that the list can be shared and gone back to. */
export function AppSearch({ words, category, categories }: { words: string; category: string; categories: { name: string; apps: number }[] }) {
  const router = useRouter();
  const [text, setText] = useState(words);
  const open = (q: string, kind: string) => {
    const query = new URLSearchParams(Object.entries({ q: q.trim(), category: kind }).filter(([, value]) => value));
    router.push(query.size ? `/apps?${query}` : "/apps");
  };
  return (
    <form className="app-search" role="search" onSubmit={(event) => { event.preventDefault(); open(text, category); }}>
      <SearchInput aria-label="Search apps" placeholder="Search apps" value={text} onChange={setText} onSearch={(value) => open(value, category)} />
      <Select aria-label="Category" value={category} options={[{ value: "", label: "All categories" }, ...categories.map((entry) => ({ value: entry.name, label: `${entry.name.charAt(0).toUpperCase()}${entry.name.slice(1)} (${entry.apps})` }))]} onChange={(event) => open(text, event.target.value)} />
    </form>
  );
}
export function ActionSearch({ base, words }: { base: string; words: string }) {
  const router = useRouter();
  return <SearchInput aria-label="Search what it can do" placeholder="Search what it can do" defaultValue={words} onSearch={(value) => router.push(`${base}${value.trim() ? `&q=${encodeURIComponent(value.trim())}` : ""}`)} />;
}

/** What the assistant may do alone, pausing, and giving the access back. */
export function AppSettings({ connection, appName, team }: { connection: Pick<Connection, "id" | "name" | "status" | "lookups" | "sample">; appName: string; team: boolean }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [lookups, setLookups] = useState(connection.lookups);
  const path = `/api/tools/connections/${connection.id}`;
  const paused = connection.status === "paused";
  return (
    <Card title="Settings">
      <Stack gap={4}>
        <Switch label="Let the assistant look things up here" hint="Only what reads. Anything that changes something is always shown to you first." checked={lookups} disabled={api.busy} onChange={async (event) => {
          const next = event.target.checked;
          setLookups(next);
          const result = await api.run(`/api/apps/connections/${connection.id}`, { method: "PATCH", body: { lookups: next } });
          if (!result.ok) { setLookups(!next); toast.error("That was not saved", result.error); }
        }} />
        {team && <span className="ui-muted">Everyone who can send from this mailbox can use this sign-in.</span>}
        <Row gap={2}>
          <Button size="sm" loading={api.busy} onClick={async () => {
            const result = await api.run(path, { method: "PATCH", body: { paused: !paused } });
            if (!result.ok) toast.error("That was not saved", result.error);
          }}>{paused ? "Resume" : "Pause"}</Button>
          <Button size="sm" variant="danger" onClick={async () => {
            if (!(await confirm({ title: `Disconnect ${connection.name}?`, message: `This app gives back its access to ${appName}. Steps made with it are deleted. The log of past calls stays.`, confirmLabel: "Disconnect", danger: true }))) return;
            const result = await api.run(path, { method: "DELETE", refresh: false });
            if (!result.ok) return void toast.error("It was not disconnected", result.error);
            toast.success(`${connection.name} is disconnected`);
            router.push("/apps");
          }}>Disconnect</Button>
        </Row>
      </Stack>
    </Card>
  );
}
