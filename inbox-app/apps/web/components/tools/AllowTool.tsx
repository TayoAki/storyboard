"use client";

import type { Definition } from "@app/db";
import { Button, useApi, useConfirm, useToast } from "@/components/ui";

/** Allow a tool as it is described now, or stop allowing it. */
export function AllowTool({ tool, connectionName, app = false }: { /** An action of an app: allowed by connecting it. */ app?: boolean; tool: Pick<Definition, "id" | "name" | "state" | "fingerprint">; connectionName: string }) {
  const api = useApi();
  const toast = useToast();
  const confirm = useConfirm();
  if (tool.state === "gone") return null;
  const allow = tool.state !== "allowed";
  const press = async () => {
    if (allow && !app && !(await confirm({ title: `Allow “${tool.name}”?`, message: `Your steps and rules may then use it on “${connectionName}”. Every single call still waits for you. If the server changes what it says about the tool, it stops until you allow it again.`, confirmLabel: "Allow" }))) return;
    const result = await api.run(`/api/tools/definitions/${tool.id}`, { method: "PATCH", body: allow ? { allowed: true, fingerprint: tool.fingerprint } : { allowed: false } });
    if (result.ok) toast.success(allow ? "The tool is allowed" : "The tool is no longer allowed");
    else toast.error("That was not saved", result.error);
  };
  return <Button size="sm" variant={allow ? "primary" : "secondary"} loading={api.busy} onClick={press}>{tool.state === "changed" ? "Allow it as it is now" : allow ? (app ? "Switch on" : "Allow") : app ? "Switch off" : "Stop allowing"}</Button>;
}
