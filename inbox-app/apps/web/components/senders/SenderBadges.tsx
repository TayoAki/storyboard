import { Badge, Row } from "@/components/ui";
import type { SenderRow } from "./types";

/** What the user decided about a sender, in words (never by colour alone). */
export function SenderBadges({ sender }: { sender: Pick<SenderRow, "status" | "blocked" | "suggestion"> }) {
  return (
    <Row gap={1} nowrap>
      {sender.status === "kept" && <Badge tone="good" icon="check">Kept</Badge>}
      {sender.status === "unsubscribed" && <Badge tone="info">Unsubscribed</Badge>}
      {sender.blocked && <Badge tone="warn" icon="archive">Not shown</Badge>}
      {sender.status === "new" && !sender.blocked && (sender.suggestion ? <Badge tone="accent">Worth a look</Badge> : <Badge>Undecided</Badge>)}
    </Row>
  );
}
