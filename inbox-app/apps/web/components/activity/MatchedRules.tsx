import type { ActivityMatch } from "@app/db";
import Link from "next/link";
import { matchedBy } from "@/lib/labels";

/** "matched by a fixed condition", "chosen by the AI, 82% sure", "kept from the same conversation, first chosen by the AI". */
export function matchedHow(match: Pick<ActivityMatch, "source" | "confidence" | "origin">): string {
  return `${match.source === "model" || match.source === "user" ? "chosen by" : match.source === "thread" ? "kept from" : "matched by"} ${matchedBy(match)}`;
}

/** Every rule that matched one email, in rule order, with how each matched. */
export function MatchedRules({ matches }: { matches: ActivityMatch[] }) {
  return (
    <ol className="act-matches">
      {matches.map((match, index) => (
        <li key={index}>
          {match.rule_id ? <Link href={`/rules/${match.rule_id}`}>{match.rule_name}</Link> : <strong>{match.rule_name} (deleted)</strong>} <span className="ui-muted">{matchedHow(match)}{match.source === "static" || match.source === "user" ? "" : `. ${match.reason}`}</span>
        </li>
      ))}
    </ol>
  );
}
