"use client";

import { Button, useApi, useToast } from "@/components/ui";

/** Put one rule directly above another. `order` is the list as the page showed it; the server refuses it if the list changed since. */
export function MoveAboveButton({ order, ruleId, ruleName, aboveId, aboveName }: { order: string[]; ruleId: string; ruleName: string; aboveId: string; aboveName: string }) {
  const api = useApi();
  const toast = useToast();
  async function move() {
    const ids = order.filter((id) => id !== ruleId);
    ids.splice(ids.indexOf(aboveId), 0, ruleId);
    const result = await api.run("/api/rules/reorder", { body: { ids } });
    if (result.ok) toast.success("Rule moved", `“${ruleName}” is now checked before “${aboveName}”.`);
    else toast.error("Could not move the rule", result.error);
  }
  return <Button size="sm" icon="chevron-up" loading={api.busy} onClick={move}>Move above “{aboveName}”</Button>;
}
