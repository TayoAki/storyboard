"use client";

import { Switch, useApi, useToast } from "@/components/ui";

/** Whether one key may put proposals in the review queue. */
export function ProposeSwitch({ keyId, keyName, on, whyNot }: { keyId: string; keyName: string; on: boolean; whyNot: string | null }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Switch label={<>May propose<span className="ui-sr-only"> ({keyName})</span></>} hint={whyNot ?? "Its proposals wait in your review queue."} checked={on} disabled={api.busy || Boolean(whyNot)} onChange={async (event) => {
      const mayPropose = event.target.checked;
      const result = await api.run(`/api/tools/server/keys/${keyId}`, { method: "PATCH", body: { mayPropose } });
      if (result.ok) toast.success(mayPropose ? "It may propose now" : "It can only read now");
      else toast.error("That was not saved", result.error);
    }} />
  );
}
