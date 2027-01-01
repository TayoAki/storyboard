import type { Message } from "@app/core";
import { Card, DateTime } from "@/components/ui";

/** The email a draft answers, above the draft: nobody should send an answer without seeing the question. */
export function Answering({ message }: { message: Message }) {
  return (
    <Card>
      <details open>
        <summary style={{ cursor: "pointer" }}><strong>{message.from.name ?? message.from.email}</strong> <span className="ui-muted">wrote <DateTime value={message.receivedAt} /></span></summary>
        <div style={{ marginTop: "var(--s-3)", maxHeight: 260, overflowY: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{message.bodyText.trim() || "(empty)"}</div>
      </details>
    </Card>
  );
}
