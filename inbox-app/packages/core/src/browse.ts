import { cleanText } from "./outbound-url";

/**
 * What the browsing assistant may do on the web, decided here and nowhere
 * else. The model proposes one step at a time; these functions say whether it
 * runs, waits for the person's OK, or is refused. Pure: no I/O.
 *
 * A page is written by a stranger and can lie about what its buttons do. So
 * the rules lean on what a step could give away: the browser is never signed
 * in to anything, secrets are never typed, and the first time anything is
 * typed on a site, or a form is sent, a person looks at it first.
 */
export const BROWSE_LIMITS = { steps: 25, goal: 2000, text: 2000, runsPerDay: 20, openMinutes: 30 } as const;

export type BrowseAction =
  | { type: "open"; url: string }
  | { type: "click"; ref: string }
  | { type: "type"; ref: string; text: string; enter: boolean }
  | { type: "select"; ref: string; value: string }
  | { type: "scroll"; direction: "down" | "up" }
  | { type: "back" }
  | { type: "done"; answer: string; found: boolean };

export type PageElement = { role: string; name: string };
export type BrowseRuling = { verdict: "go" } | { verdict: "ask"; question: string; /** Typing on this site is fine for the rest of the run once allowed. */ typing?: boolean } | { verdict: "refuse"; reason: string };

export type BrowseAddress = { ok: true; url: string; host: string } | { ok: false; error: string };
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const INSIDE = ["localhost", "local", "internal", "intranet", "lan", "home", "corp", "private", "localdomain", "arpa", "onion", "invalid"];

/** An ordinary public https page. An http or bare address is read as https. What the name points to is checked when it is opened. */
export function checkBrowseAddress(input: string): BrowseAddress {
  const no = (error: string): BrowseAddress => ({ ok: false, error });
  let text = input.trim();
  if (!text) return no("Enter an address.");
  if (text.length > 2000) return no("That address is too long.");
  if (/[\s\\<>"`{}|^\u0000-\u001f\u007f]/.test(text)) return no("That is not a web address.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && /^[a-z0-9.-]+\.[a-z]{2,}([/?#:]|$)/i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text.replace(/^http:\/\//i, "https://"));
  } catch {
    return no("That is not a web address.");
  }
  if (url.protocol !== "https:") return no("Only web pages can be opened.");
  if (url.username || url.password) return no("Leave user names and passwords out of the address.");
  if (url.port) return no("Only the normal web port can be used.");
  const labels = url.hostname.split(".");
  if (url.hostname.startsWith("[") || /^\d+$/.test(labels.at(-1)!)) return no("Use a name such as example.com, not a number address.");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label)) || INSIDE.includes(labels.at(-1)!)) return no("Only public web addresses can be opened.");
  return { ok: true, url: url.href, host: url.hostname };
}

const SECRET_FIELD = /pass\s?(word|code|phrase)|\bpin\b|card\s?(number|no\b)|credit\s?card|debit\s?card|\bcv[vc]2?\b|security code|expir(y|ation)|\biban\b|account number|sort code|routing number|social security|\bssn\b|one[- ]time|verification code|\botp\b|2fa|api key|secret|token/i;
/** A number that could be a payment card (13 to 19 digits, possibly in groups). */
const CARD = /(?:^|\D)(?:\d[ -]?){12,18}\d(?:\D|$)/;
const SERIOUS = /\b(buy|pay|payment|purchase|order|check\s?out|subscribe|unsubscribe|opt[- ]?out|donate|book|reserve|confirm|submit|send|post|publish|sign(\s|-)?(in|up|out)|log(\s|-)?(in|out)|register|join|create|delete|remove|cancel|upload|download|install|apply|authori[sz]e|accept (the )?(terms|offer|invitation)|agree)\b/i;
const HARMLESS = /^(search|find|go|next|previous|prev|back|more|menu|close|dismiss|ok|got it|skip|show|hide|view|open|expand|collapse|filters?|sort|load more|see|read|play|pause|clear|reset|toggle|(accept|allow|reject|decline|deny|refuse)( all)?( cookies?)?( & close)?|(necessary|essential) (cookies )?only|continue without accepting|×|x)\b/i;
const LOOKING = ["link", "tab", "menuitem", "option", "treeitem", "heading", "disclosuretriangle", "summary", "checkbox", "radio", "switch", "combobox", "listbox"];

const isSearch = (element: PageElement) => element.role === "searchbox" || /\b(search|find|filter|look up)\b/i.test(element.name);
const named = (element: PageElement) => `“${cleanText(element.name, 80) || element.role}”`;

/** What to do with one proposed step. `element` is the thing on the page it names, as the browser reports it; null when there is no such thing. */
export function ruleOnBrowse(action: BrowseAction, element: PageElement | null, context: { host: string; typingAllowed: boolean }): BrowseRuling {
  if (action.type === "open") {
    const address = checkBrowseAddress(action.url);
    return address.ok ? { verdict: "go" } : { verdict: "refuse", reason: address.error };
  }
  if (action.type === "scroll" || action.type === "back" || action.type === "done") return { verdict: "go" };
  if (!element) return { verdict: "refuse", reason: "That is not on the page any more." };
  const site = context.host || "this site";
  if (action.type === "type") {
    if (SECRET_FIELD.test(element.name)) return { verdict: "refuse", reason: "Passwords, codes and payment details are never typed. You have to do that part yourself." };
    if (CARD.test(action.text)) return { verdict: "refuse", reason: "That looks like a card number, which is never typed." };
    if (isSearch(element)) return { verdict: "go" };
    const text = `“${cleanText(action.text, 300)}”`;
    if (action.enter) return { verdict: "ask", typing: true, question: `Type ${text} into ${named(element)} on ${site} and press Enter? This may send it.` };
    return context.typingAllowed ? { verdict: "go" } : { verdict: "ask", typing: true, question: `Type ${text} into ${named(element)} on ${site}?` };
  }
  if (action.type === "select") return { verdict: "go" };
  if (SERIOUS.test(element.name) && !/cookie/i.test(element.name)) return { verdict: "ask", question: `Press ${named(element)} on ${site}?` };
  if (LOOKING.includes(element.role.toLowerCase()) || HARMLESS.test(element.name.trim())) return { verdict: "go" };
  return { verdict: "ask", question: `Press ${named(element)} on ${site}?` };
}

/** The step in a few words, for the list the person watches. */
export function browseLabel(action: BrowseAction, element: PageElement | null): string {
  switch (action.type) {
    case "open": {
      const address = checkBrowseAddress(action.url);
      return `Open ${address.ok ? address.host : "a page"}`;
    }
    case "click": return `Press ${element ? named(element) : "something"}`;
    case "type": return `Type “${cleanText(action.text, 120)}”${element?.name ? ` into ${named(element)}` : ""}`;
    case "select": return `Choose “${cleanText(action.value, 80)}”`;
    case "scroll": return action.direction === "down" ? "Scroll down" : "Scroll up";
    case "back": return "Go back";
    case "done": return action.found ? "Finish" : "Stop looking";
  }
}
