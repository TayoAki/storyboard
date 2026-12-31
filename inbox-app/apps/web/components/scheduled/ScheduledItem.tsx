import type { ScheduledAction } from "@app/db";
import Link from "next/link";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/activity/shared";
import { Badge, DateTime, RelativeTime } from "@/components/ui";
import { actionName, describeCancelIf, outcomeOf } from "./text";

/** One delayed action: what, for which email, which rule asked, when, and what would cancel it. Server-safe; controls are passed in. */
export function ScheduledItem({ action, select, controls }: { action: ScheduledAction; select?: ReactNode; controls?: ReactNode }) {
  const waiting = action.status === "scheduled";
  const unless = describeCancelIf(action.cancelIf);
  return (
    <li className="sch-item">
      {select}
      <div className="sch-item-main">
        <Link href={`/scheduled/${action.id}`}>
          <strong>{actionName(action)}</strong>
        </Link>{" "}
        {!waiting && <StatusBadge status={action.status} />} {action.tier >= 2 && <Badge tone="warn" icon="send">Sends email</Badge>}
        <div className="ui-muted">
          For <Link href={`/activity/${action.decisionId}`}>“{action.subject || "(no subject)"}”</Link> from {action.fromEmail}
        </div>
        <div className="ui-muted">
          {action.ruleName ? <>Rule {action.ruleId ? <Link href={`/rules/${action.ruleId}`}>“{action.ruleName}”</Link> : `“${action.ruleName}” (deleted)`}</> : "No rule on record"}
          {waiting ? <> · {unless ? `Cancelled if ${unless} first` : "Nothing cancels it but you"}</> : outcomeOf(action) && <> · {outcomeOf(action)}</>}
        </div>
      </div>
      <div>
        {waiting ? <DateTime value={action.runAt} /> : <DateTime value={action.endedAt ?? action.runAt} />}
        <div className="ui-muted">{waiting ? <RelativeTime value={action.runAt} /> : <>Was due <DateTime value={action.runAt} /></>}</div>
      </div>
      {controls}
    </li>
  );
}
