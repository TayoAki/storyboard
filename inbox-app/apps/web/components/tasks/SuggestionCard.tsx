"use client";

import { dayLabel } from "@app/core";
import type { TaskSuggestion } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { messageHref } from "@/components/mail/types";
import { Button, Card, LinkButton, Row, Stack, useApi, useToast } from "@/components/ui";
import { taskHref } from "./links";

/** One suggestion with the words it rests on. Nothing becomes a task until a button here is pressed. */
export function SuggestionCard({ suggestion, act }: { suggestion: TaskSuggestion; act: boolean }) {
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const decide = async (what: "accept" | "dismiss") => {
    const result = await api.run<{ id?: string }>(`/api/tasks/suggestions/${encodeURIComponent(suggestion.id)}`, { body: { do: what } });
    if (!result.ok) return void toast.error("That did not work", result.error);
    if (what === "accept") toast({ title: "Task made", tone: "good", action: { label: "Open it", onClick: () => router.push(taskHref(result.data.id!)) } });
  };
  return (
    <Card title={suggestion.title} description={<>From {suggestion.emailFrom}: <Link href={messageHref(suggestion.messageId)}>{suggestion.emailSubject || "(no subject)"}</Link></>}>
      <Stack gap={3}>
        <blockquote style={{ margin: 0, paddingLeft: "var(--s-3)", borderLeft: "3px solid var(--line)", overflowWrap: "anywhere" }}>{suggestion.quote}</blockquote>
        {suggestion.dueDay && <span className="ui-muted">Due {dayLabel(suggestion.dueDay)}, read from “{suggestion.dueWords}”.</span>}
        {act && (
          <Row>
            <Button variant="primary" icon="check" loading={api.busy} onClick={() => decide("accept")}>Make it a task</Button>
            <LinkButton icon="edit" href={`/tasks/new?suggestion=${encodeURIComponent(suggestion.id)}`}>Change it first</LinkButton>
            <Button variant="ghost" disabled={api.busy} onClick={() => decide("dismiss")}>Not a task</Button>
          </Row>
        )}
      </Stack>
    </Card>
  );
}
