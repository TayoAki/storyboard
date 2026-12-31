"use client";

import type { ToolCall } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Row, useApi, useToast } from "@/components/ui";

/**
 * Send it, or not. The buttons stand under the full text of the call, and
 * approving names the digest of that text: when it no longer matches, the
 * server does nothing.
 */
export function DecideCall({ call, mayApprove }: { call: Pick<ToolCall, "id" | "digest" | "status" | "connectionName" | "sample" | "email" | "problem" | "approvedFirst">; mayApprove: boolean }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const [chosen, setChosen] = useState<string | null>(null);
  const decide = async (decision: "approve" | "reject") => {
    setChosen(decision);
    const result = await api.run<{ runAt?: string; needsSecond?: string }>(`/api/tools/calls/${call.id}/decide`, { body: { decision, digest: call.digest } });
    setChosen(null);
    if (!result.ok) return void toast.error("Nothing was sent", result.error);
    if (result.data.needsSecond) return void toast.success("Not sent yet", result.data.needsSecond);
    if (decision === "approve") {
      toast.success("Approved", result.data.runAt ? "It goes out after the delay in the rule." : "It is being sent. The answer appears with the call.");
      if (!call.email) router.push(`/tools/calls/${call.id}`);
    } else toast.success("Rejected", "Nothing was sent.");
  };
  if (!mayApprove) return call.email ? <span className="ui-muted">Your role cannot approve this. You can reject it in the <Link href="/review">review queue</Link>.</span> : null;
  return (
    <Row gap={2}>
      {call.status === "waiting" && !call.problem && <Button variant="primary" icon="send" disabled={call.sample || api.busy} loading={chosen === "approve"} onClick={() => decide("approve")}>Approve and send to {call.connectionName}</Button>}
      <Button variant="danger" disabled={api.busy} loading={chosen === "reject"} onClick={() => decide("reject")}>Reject</Button>
      {call.approvedFirst.length > 0 && <span className="ui-muted">Approved by {call.approvedFirst.join(", ")}. A second person has to approve it too.</span>}
      {call.sample && <span className="ui-muted">Sample data: there is no server to send it to.</span>}
    </Row>
  );
}

export function PrepareButton({ actionId }: { actionId: string }) {
  const api = useApi();
  const toast = useToast();
  return <Button size="sm" icon="refresh" loading={api.busy} onClick={async () => {
    const result = await api.run("/api/tools/prepare", { body: { actionId } });
    if (result.ok) toast.success("Working it out", "The call appears here in a moment.");
    else toast.error("That did not work", result.error);
  }}>Work it out</Button>;
}
