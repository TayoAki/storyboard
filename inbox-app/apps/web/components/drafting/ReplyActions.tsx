"use client";

import { useRouter } from "next/navigation";
import { Button, Row } from "@/components/ui";
import { useReplyActions } from "./useReplyActions";

/** The buttons at the top of one saved reply's page. */
export function ReplyActions({ reply }: { reply: { id: string; title: string; archived: boolean } }) {
  const router = useRouter();
  const actions = useReplyActions();

  async function copy() {
    const id = await actions.duplicate(reply);
    if (id) router.push(`/drafting/replies/${id}`);
  }
  async function remove() {
    if (await actions.remove(reply, { refresh: false })) router.push("/drafting/replies");
  }

  return (
    <Row gap={2}>
      <Button icon="copy" disabled={actions.busy} onClick={() => void copy()}>Duplicate</Button>
      {reply.archived ? (
        <>
          <Button icon="undo" disabled={actions.busy} onClick={() => void actions.archive(reply, false)}>Bring back</Button>
          <Button icon="trash" variant="danger" disabled={actions.busy} onClick={() => void remove()}>Delete for good</Button>
        </>
      ) : (
        <Button icon="archive" disabled={actions.busy} onClick={() => void actions.archive(reply, true)}>Archive</Button>
      )}
    </Row>
  );
}
