import type { RuleSet } from "@app/db";
import { Badge, DateTime } from "@/components/ui";

/** Whether a set's rules can match right now, and when its schedule next changes that. */
export function SetState({ set }: { set: RuleSet }) {
  const badge = set.state.on ? <Badge tone="good">Working now</Badge> : <Badge>{set.state.why === "switched_off" ? "Switched off" : "Off now, by its schedule"}</Badge>;
  return (
    <>
      {badge}
      {set.nextChange ? <span className="ui-muted">{set.state.on ? "Stops" : "Starts"} <DateTime value={set.nextChange} /></span> : set.state.why === "outside_schedule" && <span className="ui-muted">Its dates are over, so it will not start again.</span>}
    </>
  );
}
