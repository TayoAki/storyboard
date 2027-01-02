import { lettersApart } from "./words";
import { spokenTime } from "./time";

/**
 * What a spoken sentence asks for, found by fixed patterns and never by a
 * model. Only whole sentences count: when any part is not understood the
 * answer is null and nothing happens here.
 */
export type VoiceOp = "archive" | "unarchive" | "star" | "unstar" | "mark_read" | "mark_unread" | "add_label" | "remove_label" | "trash" | "untrash";
const PLAIN = [
  "next", "previous", "open", "back", "undo", "undoAll", "reply", "replyAll", "forward", "compose", "block", "select", "translate", "copy", "comment", "layout", "labels",
  "keep", "readAloud", "readAll", "again", "stop", "help", "send", "discard", "saveDraft", "yes", "no", "handsFree",
] as const;
export type PlainCommand = (typeof PLAIN)[number];
export type VoiceCommand =
  | { do: PlainCommand }
  | { do: "change"; op: VoiceOp; label?: string }
  /** Null: no time was said, so ask. */
  | { do: "snooze"; until: string | null }
  /** An answer to the open email. `who` is the name that was said, when it was one. */
  | { do: "tell"; text: string; who: string | null }
  /** A change to the text being written. */
  | { do: "rewrite"; how: string }
  | { do: "find"; words?: string; from?: string }
  | { do: "go"; href: string; label: string }
  /** Understood, but it cannot be done by voice. */
  | { do: "cannot"; why: string };
export type VoicePlace = {
  now: Date;
  timezone: string;
  /** Names of the mailbox's labels. */
  labels?: readonly string[];
  screens?: readonly { label: string; href: string }[];
  /** An email is being written: changes to the text make sense. */
  writing?: boolean;
  /** Short answers such as "later" and "skip" make sense: one email after another is on the screen. */
  round?: boolean;
};

const IT = "(?: (?:it|this|that|these|those|them|(?:this|that|the|these|those) (?:one|ones|emails?|mails?|messages?|conversations?|threads?)))";
const ANY = `${IT}?`;
const EMAIL = "(?:emails?|mails?|messages?|conversations?|one|threads?)";
const plain = (pattern: string) => new RegExp(`^(?:${pattern})$`);

const FIXED: [RegExp, VoiceCommand][] = [
  [plain(`archive${ANY}|(?:file|put)${IT} away|move${IT} to (?:the )?archive`), { do: "change", op: "archive" }],
  [plain(`unarchive${ANY}|(?:move|put|bring)${IT} (?:back )?(?:in|into|to) (?:the |my )?inbox|back to (?:the )?inbox`), { do: "change", op: "unarchive" }],
  [plain(`(?:take|get|bring)${IT} (?:back )?(?:out of|from) (?:the )?(?:trash|bin)|undelete${ANY}|restore${ANY}`), { do: "change", op: "untrash" }],
  [plain(`star${ANY}|add a star(?: to${IT})?|put a star on${IT}`), { do: "change", op: "star" }],
  [plain(`unstar${ANY}|(?:remove|take off) the star(?: from${IT})?`), { do: "change", op: "unstar" }],
  [plain(`mark${ANY} (?:as )?read|mark as read`), { do: "change", op: "mark_read" }],
  [plain(`mark${ANY} (?:as )?(?:unread|not read|new)|keep${IT} unread`), { do: "change", op: "mark_unread" }],
  [plain(`next(?: ${EMAIL})?|(?:go to |show(?: me)? |move to )?the next(?: ${EMAIL})?|move on|go on|keep going|continue`), { do: "next" }],
  [plain(`previous(?: ${EMAIL})?|(?:go to |show(?: me)? )?the (?:previous|last) ${EMAIL}|(?:go )?back one|one back`), { do: "previous" }],
  [plain(`open${ANY}|show${IT}`), { do: "open" }],
  [plain("go back|back|back to the list|close(?: it| this| the email)?"), { do: "back" }],
  [plain("undo(?: it| that| this| the last(?: one| change)?)?|take (?:it|that) back|put (?:it|that) back"), { do: "undo" }],
  [plain("undo (?:all(?: of (?:it|that|them))?|everything|them all|it all)"), { do: "undoAll" }],
  [plain(`reply(?: to${IT}| to (?:him|her|them))?|answer${ANY}|write back|respond(?: to${IT})?`), { do: "reply" }],
  [plain("reply (?:to )?(?:all|everyone|everybody)|answer everyone"), { do: "replyAll" }],
  [plain(`forward${ANY}|pass${IT} on`), { do: "forward" }],
  [plain(`(?:write|start|compose)(?: an?)?(?: new)? (?:email|mail|message)|compose|new (?:email|mail|message)`), { do: "compose" }],
  [plain("block (?:this sender|the sender|them|him|her|this person|this|these people)|stop (?:mail|emails?) from (?:this sender|them|him|her|this person)"), { do: "block" }],
  [plain(`select${ANY}|unselect${ANY}|pick${IT}`), { do: "select" }],
  [plain(`translate${ANY}`), { do: "translate" }],
  [plain(`copy${ANY}|copy the text`), { do: "copy" }],
  [plain("comment(?: for (?:my|the) team)?|add a comment|leave a comment"), { do: "comment" }],
  [plain("(?:switch|change) (?:the )?(?:view|layout)|(?:list|split) view"), { do: "layout" }],
  [plain(`label${ANY}|add a label|labels`), { do: "labels" }],
  [plain(`read${IT}(?: to me)?(?: (?:aloud|out loud|out))?|read (?:aloud|to me|out loud)|what does (?:it|this|this email) say`), { do: "readAloud" }],
  [plain("read (?:it all|all of it|the whole (?:thing|email|message)|everything|the rest|the full (?:email|message))|the whole (?:thing|email)|read more|more"), { do: "readAll" }],
  [plain("(?:say|read) (?:that|it) again|again|repeat(?: that| it)?|what|sorry|pardon|once more"), { do: "again" }],
  [plain("stop(?: it| reading| talking| listening)?|quiet|be quiet|pause|enough|that'?s enough|that'?s all|finish|i'?m done"), { do: "stop" }],
  [plain("(?:what|which things) can i say|what can you do|show (?:me )?(?:the )?commands|help(?: me)?|commands"), { do: "help" }],
  [plain(`(?:yes )?send(?:${IT}| the (?:reply|answer|draft))?(?: now| off)?|yes send`), { do: "send" }],
  [plain("save(?: it| this)?(?: as)?(?: a)? draft|save it(?: for later)?|keep (?:it )?as a draft"), { do: "saveDraft" }],
  [plain("discard(?: it| this| the (?:draft|reply))?|throw (?:it|this) away|never ?mind(?: the reply)?|cancel(?: it| that| this)?"), { do: "discard" }],
  [plain("yes|yes please|yeah|yep|do it|yes do it|go ahead|ok do it|okay do it|sure|that'?s right|correct"), { do: "yes" }],
  [plain("no|no thanks|no thank you|nope|don'?t|do not|don'?t do (?:it|that)"), { do: "no" }],
  [plain("(?:read|go through) (?:me )?(?:my|the) (?:inbox|mail|emails?|new mail|unread mail|unread emails?)(?: (?:to|with) me)?(?: aloud| out loud)?|hands ?free"), { do: "handsFree" }],
];
/** Only while going through mail one by one, where one word is an answer. */
const IN_A_ROUND: [RegExp, VoiceCommand][] = [
  [plain("skip(?: it| this(?: one)?)?|keep(?: it| this)?(?: in (?:the |my )?inbox)?|leave (?:it|this)(?: there)?|pass|not now|next(?: one)?"), { do: "keep" }],
  [plain("done|file(?: it)?|gone|away"), { do: "change", op: "archive" }],
];
const DELETES = plain(`(?:delete|trash|erase|bin)${ANY}|(?:throw|put|move)${IT} (?:in|into|to) (?:the )?(?:trash|bin)|get rid of${IT}`);

const spoken = (text: string) => text.toLowerCase().replace(/’/g, "'").replace(/[.,!?;:"“”…]/g, " ").replace(/\s+/g, " ").trim();
/** Politeness and hesitation at either end. */
function core(text: string): string {
  let out = text.replace(/’/g, "'").replace(/\s+/g, " ").trim().replace(/[.!?…\s]+$/, "");
  for (let before = ""; before !== out; ) {
    before = out;
    out = out.replace(/^(?:please|ok(?:ay)?|hey|hi|so|well|now|just|um+|uh+|er+|and|then|alright|(?:can|could|would|will) you(?: please)?|i(?:'d| would) like (?:you )?to|i want (?:you )?to|let'?s)[, ]+/i, "").replace(/[, ]+(?:please|thanks|thank you|now|for me)$/i, "");
  }
  return out;
}
const closest = (said: string, names: readonly string[]): string | null => {
  const key = (text: string) => spoken(text).replace(/[^\p{L}\p{N}]/gu, "");
  const wanted = key(said);
  if (!wanted) return null;
  return names.find((name) => key(name) === wanted) ?? names.find((name) => { const other = key(name); return other.length >= 5 && lettersApart(other, wanted) <= (other.length >= 9 ? 2 : 1); }) ?? names.find((name) => key(name) === wanted.replace(/s$/, "") || key(name) === `${wanted}s`) ?? null;
};
const withoutSend = (text: string) => text.replace(/[, ]+(?:and |then )+send (?:it|this|that)(?: off| now)?$/i, "").trim();

const VIEWS = [["inbox", "/mail"], ["starred", "/mail?view=starred"], ["drafts", "/mail?view=drafts"], ["sent", "/mail?view=sent"], ["archive", "/mail?view=archived"], ["archived", "/mail?view=archived"], ["all mail", "/mail?view=all"], ["trash", "/mail?view=trash"], ["bin", "/mail?view=trash"], ["snoozed", "/mail/snoozed"], ["outbox", "/mail/compose/outbox"], ["signatures", "/mail/signatures"]] as const;

function one(text: string, place: VoicePlace): VoiceCommand | null {
  const said = spoken(text);
  if (!said) return null;
  const fixed = [...(place.round ? IN_A_ROUND : []), ...FIXED].find(([pattern]) => pattern.test(said));
  if (fixed) return fixed[1];
  // While something is being written, "delete this" is about that.
  if (DELETES.test(said)) return place.writing ? { do: "discard" } : { do: "change", op: "trash" };
  let match: RegExpExecArray | null;

  if (place.writing) {
    if (/^(?:a (?:bit|little) )?(?:more |less |much )?(?:shorter|longer|warmer|friendlier|friendly|formal|casual|polite|politer|simpler|clearer|direct|firmer)$/.test(said)) return { do: "rewrite", how: text };
    if (/^(?:make|rewrite|write|change|rephrase|turn|translate) (?:it|this|that|the (?:reply|draft|email|text|answer|message))(?: .+)?$/.test(said) || /^(?:add|include|mention|remove|take out|leave out|drop|fix|start with|end with) .+$/.test(said)) return { do: "rewrite", how: withoutSend(text) };
  }

  if ((match = new RegExp(`^(?:snooze|put off|postpone|put${IT} aside|bring${IT} back|remind me(?: about${IT})?(?: again)?)${ANY}(?: (.+))?$`).exec(said)) || (place.round && (match = /^((?:later|tomorrow|tonight|next week|the weekend)(?: .+)?)$/.exec(said)))) {
    // The time is read from the words as they were said: "9:30" loses its colon above.
    const wanted = match[1];
    const starts = [...text.matchAll(/(?<=\s|^)\S/g)].map((start) => start.index);
    const words = wanted && (starts.map((start) => text.slice(start)).find((rest) => spoken(rest) === wanted) ?? wanted);
    if (!words) return { do: "snooze", until: null };
    const at = spokenTime(words, place.now, place.timezone);
    return at ? { do: "snooze", until: at.toISOString() } : said.startsWith("remind") ? null : { do: "cannot", why: `I did not get the time in “${words}”. Say it like “until Monday at nine”.` };
  }

  if ((match = new RegExp(`^(?:(?:remove|take off) (?:the )?label (.+?)(?: from${IT})?|unlabel${ANY} (.+))$`).exec(said))) {
    const label = closest((match[1] ?? match[2])!, place.labels ?? []);
    return label ? { do: "change", op: "remove_label", label } : { do: "cannot", why: `There is no label “${match[1] ?? match[2]}”.` };
  }
  if ((match = new RegExp(`^(?:(?:label|tag|file)${ANY}(?: (?:as|with|under|in))? (.+)|add (?:the )?label (.+?)(?: to${IT})?|add (.+) label)$`).exec(said))) {
    const name = (match[1] ?? match[2] ?? match[3])!;
    const label = closest(name, place.labels ?? []);
    return label ? { do: "change", op: "add_label", label } : { do: "cannot", why: `There is no label “${name}”. Say “label this” to choose one or make a new one.` };
  }

  if ((match = /^(?:go to|open|show(?: me)?|take me to|back to)(?: the| my)? (.+?)(?: (?:screen|page|folder|label))?$/.exec(said))) {
    const name = match[1]!;
    const view = VIEWS.find(([label]) => label === name);
    if (view) return { do: "go", href: view[1], label: view[0] };
    const screen = closest(name, (place.screens ?? []).map((entry) => entry.label));
    if (screen) return { do: "go", href: place.screens!.find((entry) => entry.label === screen)!.href, label: screen };
    const label = closest(name, place.labels ?? []);
    if (label) return { do: "go", href: `/mail?label=${encodeURIComponent(label)}`, label };
  }
  // A sender, and nothing more: "from Ines that I have not answered" is a question for the assistant.
  if ((match = /^(?:(?:show me|find|search for|get|open) )?(?:me )?(?:all |everything |the |my )*(?:emails?|mails?|messages?|everything) from ([\p{L}\p{N}' .@-]{2,60})$/iu.exec(text)) && match[1]!.trim().split(/\s+/).length <= 4 && !/\b(?:that|which|who|about|since|last|this|before|after|and|or|with)\b/i.test(match[1]!)) return { do: "find", from: match[1]!.trim() };
  if ((match = /^(?:search(?: (?:my )?(?:mail|inbox|emails?))?(?: for)?|look for|find) (.{2,120})$/i.exec(text)) && !/^(?:me|out|a time|time)\b/i.test(match[1]!)) return { do: "find", words: match[1]!.trim() };

  if ((match = /^(?:reply|answer|respond|write back)(?: to)?(?: (?:him|her|them|this|it))?(?:,|:)?(?: (?:saying|and say|to say|that|with))? (.{2,2000})$/i.exec(text)) && !/^(?:to|all|later|the)\b/i.test(match[1]!)) return { do: "tell", text: withoutSend(match[1]!), who: null };
  if ((match = /^(?:tell|let) (him|her|them|everyone|everybody|[\p{L}'-]+)(?: know)?(?:,)?(?: that)? (.{2,2000})$/iu.exec(text)) && !/^(?:me|us|you|it|this|that|the|my)$/i.test(match[1]!)) return { do: "tell", text: withoutSend(text), who: /^(?:him|her|them|everyone|everybody)$/i.test(match[1]!) ? null : match[1]! };
  if ((match = /^say (?:that )?(.{2,2000})$/i.exec(text))) return { do: "tell", text: withoutSend(match[1]!), who: null };
  return null;
}

const CHAIN = new Set<VoiceCommand["do"]>(["change", "snooze", "next", "previous", "open", "labels", "select", "keep"]);
const leaves = (command: VoiceCommand) => command.do === "snooze" || (command.do === "change" && (command.op === "archive" || command.op === "trash" || command.op === "mark_unread"));
const JOIN = /(?:,? and then |,? then |,? and |, )/gi;

/** One to four commands in the order they were said, or null. */
export function voiceCommands(text: string, place: VoicePlace): VoiceCommand[] | null {
  const said = core(text);
  const read = (part: string, depth: number): VoiceCommand[] | null => {
    const whole = one(core(part), place);
    if (whole && whole.do !== "cannot") return [whole];
    if (depth < 4) {
      for (const join of part.matchAll(JOIN)) {
        const first = one(core(part.slice(0, join.index)), place);
        if (!first || !CHAIN.has(first.do)) continue;
        // "… and open the next one" stands for the one that takes its place.
        const rest = read(part.slice(join.index + join[0].length).replace(/^open the next(?: one| email)?[.!]?$/i, "open it"), depth + 1);
        if (rest?.every((command) => CHAIN.has(command.do))) {
          const jumps = /open the next/i.test(part) && !leaves(first) && rest[0]!.do === "open";
          return [first, ...(jumps ? [{ do: "next" } as const] : []), ...rest];
        }
      }
    }
    return whole ? [whole] : null;
  };
  if (/^open the next(?: one| email)?$/i.test(said)) return [{ do: "next" }, { do: "open" }];
  return read(said, 1);
}

/** What can be said, for the help and the settings page. Each example is understood: a test reads them all. */
export const VOICE_EXAMPLES: { title: string; where: "anywhere" | "mail" | "writing" | "round"; say: string[] }[] = [
  { title: "An email", where: "mail", say: ["Archive this", "Archive this and open the next one", "Snooze it until Monday at nine", "Star this", "Mark it unread", "Undo that"] },
  { title: "An answer", where: "mail", say: ["Reply", "Tell them Friday works", "Reply that I am away until Tuesday", "Read it to me"] },
  { title: "While you write", where: "writing", say: ["Make it shorter", "Make it more formal", "Add that parking is free", "Send it"] },
  { title: "Finding things", where: "anywhere", say: ["Go to the inbox", "Search for invoice", "Show me emails from Ana", "New email"] },
  { title: "One after another", where: "round", say: ["Read my inbox", "Archive", "Later", "Skip", "Read it all", "Undo everything", "Stop"] },
];
