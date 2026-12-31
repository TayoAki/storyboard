"use client";

import { useRouter } from "next/navigation";
import { Button, useApi, useConfirm, useToast } from "@/components/ui";

/** Make the rule what it was at this version. */
export function RestoreVersionButton({ ruleId, ruleName, version, on }: { ruleId: string; ruleName: string; version: number; /** Whether the rule was on in that version. */ on: boolean }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  async function restore() {
    const ok = await confirm({
      title: `Bring back version ${version} of “${ruleName}”?`,
      message: `Every setting goes back to how it was, and the rule will be ${on ? "on" : "off"}. It keeps its place in the list. This is recorded as a new version, so you can go back again.`,
      confirmLabel: "Bring it back",
    });
    if (!ok) return;
    const result = await api.run<{ changed: boolean }>(`/api/rules/${encodeURIComponent(ruleId)}/versions/${version}/restore`);
    if (!result.ok) return void toast.error("Could not bring back this version", result.error);
    if (result.data.changed) toast.success(`Version ${version} is back`, ruleName);
    else toast({ title: "Nothing to change", description: "The rule is already exactly like that version." });
    router.push(`/rules/${ruleId}/history`);
  }
  return <Button variant="primary" icon="undo" loading={api.busy} onClick={restore}>Bring back this version</Button>;
}

/** Bring back a deleted rule. It returns switched off. */
export function RestoreDeletedButton({ ruleId, ruleName }: { ruleId: string; ruleName: string }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  async function restore() {
    const result = await api.run<{ id: string; name: string }>(`/api/rules/deleted/${encodeURIComponent(ruleId)}/restore`);
    if (!result.ok) return void toast.error(`Could not bring back “${ruleName}”`, result.error);
    toast({ title: `“${result.data.name}” is back`, description: "It is off until you turn it on.", tone: "good", action: { label: "Open it", onClick: () => router.push(`/rules/${result.data.id}`) } });
  }
  return <Button size="sm" icon="undo" loading={api.busy} onClick={restore}>Bring back</Button>;
}
