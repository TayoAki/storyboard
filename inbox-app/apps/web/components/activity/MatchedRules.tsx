import type { ActivityMatch } from "@app/db";
import Link from "next/link";
import { SOURCE_TEXT } from "@/lib/labels";

/** "matched by a fixed condition", "chosen by the AI, 82% sure". */
export function matchedHow(match: Pick<ActivityMatch, "source" | "confidence">): string {
  if (match.source === "model") return `chosen by the AI${match.confidence != null ? `, ${Math.round(match.confidence * 100)}% sure` : ""}`;
  return `matched by a ${SOURCE_TEXT[match.source] ?? match.source}`;
}

/** Every rule that matched one email, in rule order, with how each matched. */
export function MatchedRules({ matches }: { matches: ActivityMatch[] }) {
  return (
    <ol className="act-matches">
      {matches.map((match, index) => (
        <li key={index}>
          {match.rule_id ? <Link href={`/rules/${match.rule_id}`}>{match.rule_name}</Link> : <strong>{match.rule_name} (deleted)</strong>} <span className="ui-muted">{matchedHow(match)}{match.source === "static" ? "" : `. ${match.reason}`}</span>
        </li>
      ))}
    </ol>
  );
}
