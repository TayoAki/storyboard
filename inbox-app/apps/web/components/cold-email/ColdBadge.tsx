import type { ColdCheck } from "@app/db";
import { Badge } from "@/components/ui";

/** What an email turned out to be, counting the user's own correction. */
export function ColdBadge({ check }: { check: Pick<ColdCheck, "verdict" | "correction"> }) {
  if (check.correction === "not_cold") return <Badge tone="info" icon="edit">Not cold, you said</Badge>;
  if (check.correction === "cold") return <Badge tone="info" icon="edit">Cold, you said</Badge>;
  return check.verdict === "cold" ? <Badge tone="warn">Cold</Badge> : <Badge>Not cold</Badge>;
}
