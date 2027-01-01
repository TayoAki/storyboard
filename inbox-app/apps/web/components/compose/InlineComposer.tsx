"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, apiRequest, Button, ErrorState, LinkButton, Skeleton, Stack } from "@/components/ui";
import { ReplyingWarning } from "@/components/team/Presence";
import { Composer } from "./Composer";
import type { ComposeWarning } from "./start";
import { OUTBOX_URL, type ComposerInitial } from "./types";

export type Writing = { kind: "reply" | "replyAll" | "forward" | "draft"; id: string };

const NAMES: Record<Writing["kind"], string> = { reply: "Reply", replyAll: "Reply to all", forward: "Forward", draft: "Draft" };

/** An answer written where the conversation is read. The same editor as on the writing page, with the less used parts folded away. */
export function InlineComposer({ writing, threadId, onDone }: { writing: Writing; threadId: string; /** Sent, saved, discarded or closed. */ onDone: (sentAndDone?: boolean, sent?: boolean) => void }) {
  const [start, setStart] = useState<{ initial: ComposerInitial; warning: ComposeWarning | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  const { kind, id } = writing;
  useEffect(() => {
    let wanted = true;
    setStart(null);
    setError(null);
    void apiRequest<{ initial: ComposerInitial; warning: ComposeWarning | null }>(`/api/mail/compose/start?${new URLSearchParams({ [kind]: id })}`, { method: "GET" }).then((result) => {
      if (!wanted) return;
      if (result.ok) setStart(result.data);
      else setError(result.error);
    });
    return () => { wanted = false; };
  }, [kind, id]);
  const ready = start !== null;
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest" }); }, [ready]);

  return (
    <section ref={box} className="mail-inline-compose" aria-label={NAMES[kind]}>
      {error ? (
        <ErrorState title="This cannot be written here" message={error} action={<Button onClick={() => onDone()}>Close</Button>} />
      ) : !start ? (
        <div aria-busy="true"><Skeleton lines={5} /></div>
      ) : (
        <Stack gap={3}>
          {start.warning && <Alert tone="warn" title={start.warning.title} actions={start.warning.outbox ? <LinkButton size="sm" href={OUTBOX_URL}>Open the outbox</LinkButton> : undefined}>{start.warning.text}</Alert>}
          {kind !== "forward" && <ReplyingWarning threadId={threadId} />}
          <Composer initial={start.initial} threadId={threadId} onLeave={onDone} />
        </Stack>
      )}
    </section>
  );
}
