import { formatDay } from "@app/core";
import { describeGoal, type GoalProgress, type GoalWeek } from "@app/db";
import { Badge } from "@/components/ui";
import { count, percent, plural } from "./format";

/** The words for a goal and its weeks, shared by the list and the goal's own page. */
export const GoalBadge = ({ week }: { week: GoalWeek }) =>
  week.reached === null ? <Badge>Not enough yet</Badge> : week.reached ? <Badge tone="good" icon="check">{week.finished ? "Reached" : "On track"}</Badge> : <Badge tone="warn" icon="alert">{week.finished ? "Missed" : "Behind"}</Badge>;

export const weekResult = (kind: GoalProgress["goal"]["kind"], week: GoalWeek) =>
  week.judged === 0 ? (kind === "reply_within" ? "No answers" : "Not counted") : kind === "reply_within" ? `${week.met} of ${plural(week.judged, "answer")} in time (${percent(Math.floor(week.percent! * 10) / 10)})` : `${week.met} of ${plural(week.judged, "counted day")} at or under it`;

/** Whole weeks that could be judged, and how many of them reached the goal. */
export function record(progress: GoalProgress): string {
  const judged = progress.weeks.filter((week) => week.finished && week.reached !== null);
  return judged.length === 0 ? "No finished week could be judged yet." : `Reached in ${judged.filter((week) => week.reached).length} of the last ${plural(judged.length, "week")} that could be judged.`;
}

export function beside(progress: GoalProgress): string | null {
  if (progress.latest) return `Last count: ${count(progress.latest.conversations)}${progress.latest.capped ? "+" : ""} on ${formatDay(progress.latest.day)}.`;
  if (progress.goal.kind !== "reply_within") return null;
  return progress.overdue === 0 ? "No unanswered conversation is past this time." : `${plural(progress.overdue, "unanswered conversation")} ${progress.overdue === 1 ? "is" : "are"} past this time. Not all need an answer.`;
}
export { describeGoal };
