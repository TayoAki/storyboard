import type { ManagedRule, RuleActor, RuleVersion } from "@app/db";
import type { IconName, Tone } from "@/components/ui";
import { ruleLines } from "./summary";

/** Words for rule history. No I/O. */

export function changeTitle(entry: Pick<RuleVersion, "change" | "place" | "previousPlace" | "restoredVersion" | "digest">): string {
  switch (entry.change) {
    case "existing": return "History starts here";
    case "created": return "Created";
    case "edited": return "Edited";
    case "turned_on": return "Turned on";
    case "turned_off": return "Turned off";
    case "moved": return entry.previousPlace && entry.place ? `Moved from place ${entry.previousPlace} to ${entry.place} in the list` : "Moved in the list";
    case "deleted": return "Deleted";
    case "digest_added": return `Now listed in the digest “${entry.digest ?? ""}”`;
    case "digest_removed": return `No longer listed in the digest “${entry.digest ?? ""}”`;
    case "restored": return entry.restoredVersion ? `Version ${entry.restoredVersion} brought back` : "Brought back";
  }
}

export const CHANGE_LOOK: Record<RuleVersion["change"], { icon: IconName; tone: Tone }> = {
  existing: { icon: "clock", tone: "neutral" },
  created: { icon: "plus", tone: "good" },
  edited: { icon: "edit", tone: "info" },
  turned_on: { icon: "check-circle", tone: "good" },
  turned_off: { icon: "x-circle", tone: "neutral" },
  moved: { icon: "sort", tone: "neutral" },
  deleted: { icon: "trash", tone: "bad" },
  digest_added: { icon: "mail", tone: "neutral" },
  digest_removed: { icon: "mail", tone: "neutral" },
  restored: { icon: "undo", tone: "info" },
};

/** Who made a change. For a rule the app keeps, a change nobody signed came from its own screen. */
export function describeActor(actor: RuleActor | null, managed: ManagedRule | null = null): string {
  if (!actor) return managed ? `From the ${managed.screen} screen` : "Not recorded who";
  const who = actor.label || "someone";
  if (actor.kind === "assistant") return `The assistant, confirmed by ${who}`;
  return actor.kind === "api" ? `API key “${who}”` : who;
}

/** The names of the settings that differ between two versions: "From", "Then", "Trust". */
export function changedSettings(before: RuleVersion["rule"], after: RuleVersion["rule"]): string[] {
  const group = (rule: RuleVersion["rule"]) => {
    const groups = new Map<string, string>();
    for (const line of ruleLines(rule).split("\n")) {
      const at = line.indexOf(":");
      const key = line.slice(0, at);
      groups.set(key, `${groups.get(key) ?? ""}${line.slice(at)}\n`);
    }
    return groups;
  };
  const a = group(before);
  const b = group(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((key) => a.get(key) !== b.get(key)).map((key) => (key === "Then" ? "What it does" : key === "On" ? "On or off" : key));
}
