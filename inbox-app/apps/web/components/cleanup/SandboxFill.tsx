"use client";

import { Button, Row, useApi, useToast } from "@/components/ui";

/** Sandbox accounts only: add a few thousand made-up old conversations to try cleanup on. */
export function SandboxFill({ count }: { count: number }) {
  const api = useApi();
  const toast = useToast();
  return (
    <Row>
      <Button
        icon="flask"
        loading={api.busy}
        onClick={async () => {
          const result = await api.run<{ threads: number; messages: number }>("/api/cleanup/sandbox-fill", { body: { count } });
          if (result.ok) toast.success(`Added ${result.data.threads.toLocaleString("en-US")} conversations`, "Newsletters, notifications, receipts and mail from people, going back three years. No rule ran on them.");
          else toast.error("Could not add sample mail", result.error);
        }}
      >
        Fill with old mail
      </Button>
      <span className="ui-muted">Adds {count.toLocaleString("en-US")} made-up, back-dated conversations to this sandbox mailbox.</span>
    </Row>
  );
}
