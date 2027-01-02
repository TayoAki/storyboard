/**
 * The assistant in Microsoft Teams lives in the chat a person has with
 * themselves. What is meant for it, and what is only a note, is decided here. Pure.
 */

/** In front of everything the app writes there, so that it never answers itself. */
export const TEAMS_MARK = "Inbox app ›";
/** After a word with it, for this long, no opening word is needed. */
export const TEAMS_ACTIVE_MINUTES = 10;
const OPENING = /^(?:(?:hey|hi|hello|ok|okay)[\s,]+)?@?inbox(?=$|[\s,:;.!?–—-])[\s,:;.!–—-]*/i;

/** What somebody wrote to the assistant, without the opening word. Null: a note of their own, or the app's own words. */
export function saidToTeams(raw: string, talk: { every: boolean; active: boolean }): string | null {
  const text = raw.replace(/\u00a0/g, " ").trim();
  if (!text || text.startsWith(TEAMS_MARK)) return null;
  const rest = text.replace(OPENING, "");
  return rest !== text ? rest.trim() : talk.every || talk.active ? text : null;
}

export type TeamsCommand = { kind: "new" } | { kind: "help" } | { kind: "press"; yes: boolean; /** Which card, when it was said. */ card: number | null } | { kind: "ask" };
export function teamsCommand(text: string): TeamsCommand {
  const words = text.trim().toLowerCase().replace(/[.!]+$/, "");
  if (!words || words === "help" || words === "?") return { kind: "help" };
  if (/^(new|start over|new conversation)$/.test(words)) return { kind: "new" };
  const press = /^(yes|no)(?:[\s,]+(?:number\s+)?([1-9]))?$/.exec(words);
  return press ? { kind: "press", yes: press[1] === "yes", card: press[2] ? Number(press[2]) : null } : { kind: "ask" };
}
