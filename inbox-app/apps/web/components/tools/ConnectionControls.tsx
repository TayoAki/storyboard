"use client";

import type { Connection } from "@app/db";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Field, FormActions, InlineEdit, Input, Row, Stack, useApi, useConfirm, useToast } from "@/components/ui";

type View = Pick<Connection, "id" | "name" | "status" | "hasSecret" | "secretHint" | "sample">;

export function ConnectionName({ connection }: { connection: Pick<Connection, "id" | "name"> }) {
  const api = useApi();
  return <InlineEdit label="Name of the connection" required maxLength={60} value={connection.name} onSave={async (name) => { const result = await api.run(`/api/tools/connections/${connection.id}`, { method: "PATCH", body: { name } }); return result.ok ? null : result.error; }} />;
}

export function CheckButton({ connection }: { connection: View }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Button size="sm" icon="refresh" loading={api.busy} disabled={connection.sample || connection.status === "checking"} onClick={async () => {
      const result = await api.run(`/api/tools/connections/${connection.id}/check`);
      if (!result.ok) toast.error("It could not be checked", result.error);
    }}>Check now</Button>
  );
}

/** Pause, change the key, remove. */
export function ConnectionSettings({ connection, canKeepSecrets }: { connection: View; canKeepSecrets: boolean }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  const router = useRouter();
  const [secret, setSecret] = useState("");
  const path = `/api/tools/connections/${connection.id}`;
  const paused = connection.status === "paused";
  const change = async (body: object, done: string) => {
    const result = await api.run(path, { method: "PATCH", body });
    if (result.ok) toast.success(done);
    else toast.error("That was not saved", result.error);
    return result.ok;
  };
  return (
    <Card title="Settings">
      <Stack gap={4}>
        {!connection.sample && (
          <form onSubmit={async (event) => { event.preventDefault(); if (secret && (await change({ secret }, "The new key is saved"))) setSecret(""); }}>
            <Field label={connection.hasSecret ? "Replace the key" : "Add a key"} hint={connection.hasSecret ? `The one in use ends in ${connection.secretHint}.` : canKeepSecrets ? "No key is sent now." : "This server cannot store keys: APP_ENCRYPTION_KEY is not set."}>
              <Input type="password" autoComplete="off" spellCheck={false} disabled={!canKeepSecrets} value={secret} onChange={(event) => setSecret(event.target.value)} />
            </Field>
            <FormActions>
              <Button type="submit" size="sm" loading={api.busy} disabled={!secret}>Save the key</Button>
              {connection.hasSecret && <Button size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: "Use no key?", message: "The server will be called without one.", confirmLabel: "Forget the key", danger: true })) await change({ secret: "" }, "The key is forgotten"); }}>Forget the key</Button>}
            </FormActions>
          </form>
        )}
        <Row gap={2}>
          <Button size="sm" loading={api.busy} onClick={() => change({ paused: !paused }, paused ? "It can be used again" : "Nothing is sent there now")}>{paused ? "Resume" : "Pause"}</Button>
          <Button size="sm" variant="danger" onClick={async () => {
            if (!(await confirm({ title: `Remove “${connection.name}”?`, message: "Its key, its tools and the steps made from them are deleted. The log of past calls stays.", confirmLabel: "Remove", danger: true }))) return;
            const result = await api.run(path, { method: "DELETE", refresh: false });
            if (!result.ok) return void toast.error("It was not removed", result.error);
            toast.success("Removed");
            router.push("/tools/connections");
          }}>Remove</Button>
        </Row>
      </Stack>
    </Card>
  );
}
