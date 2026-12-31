/**
 * Where a link in an email really goes, and whether what it says is honest
 * about it. Links are never put in the shown email itself: the screen lists
 * them beside it, each with its real destination.
 */
export type EmailLink = {
  /** The number shown next to the link in the email. From 1. */
  n: number;
  kind: "web" | "mail";
  /** What the email shows for it. Text from a stranger. */
  text: string;
  /** The parsed address, or the email address of a mail link. */
  target: string;
  /** The site it goes to, as the browser would name it, or the email address. */
  host: string;
  /** Why to look twice, in plain words. Empty when nothing stands out. */
  warnings: string[];
};

const MAX_TARGET = 4000;
/** File endings that look like a site's name but are not one. */
const FILE = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|png|jpe?g|gif|zip|html?|js|css|md|json|xml|ics)$/i;

/** What a browser would make of an address written in an attribute: spaces and line breaks inside the scheme do not count. */
const asBrowser = (href: string) => href.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "");

/** The name of a site (or the domain of an email address) that a text claims to be, or null. */
export function claimedHost(text: string): string | null {
  const plain = text.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, "").trim();
  const written = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#\s]+)/i.exec(plain)?.[1] ?? /\bhttps?:\/\/([^/?#\s]+)/i.exec(plain)?.[1] ?? (/^\S+$/.test(plain) ? plain.split(/[/?#]/)[0]! : null) ?? /\bwww\.[^/?#\s]+/i.exec(plain)?.[0] ?? null;
  if (!written) return null;
  const host = written.split("@").pop()!.replace(/:\d+$/, "").replace(/[.,;:!)»”"']+$/, "").toLowerCase();
  if (!/^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}]{2,24}$/u.test(host)) return null;
  return FILE.test(host) && !/^(https?:|www\.)/i.test(plain) ? null : host;
}

const bare = (host: string) => host.replace(/^www\./, "");
/** The same site, or one part of the other ("mail.shop.test" and "shop.test"). */
const related = (a: string, b: string) => bare(a) === bare(b) || bare(a).endsWith(`.${bare(b)}`) || bare(b).endsWith(`.${bare(a)}`);

/** How a host written with other letters is named on the wire, so the two can be compared. */
function wireName(host: string): string {
  try {
    return new URL(`http://${host}/`).hostname;
  } catch {
    return host;
  }
}

export type LinkTarget = Omit<EmailLink, "n" | "text" | "warnings"> & { own: string[] };

/** Null: not a web or mail address, so there is nowhere the app would let it go. "": it points inside the email itself. */
export function linkTarget(href: string): LinkTarget | null | "" {
  const written = asBrowser(href);
  if (!written || written.startsWith("#")) return "";
  if (written.length > MAX_TARGET) return null;
  if (/^mailto:/i.test(written)) {
    let address = written.slice(7).split("?")[0]!;
    try {
      address = decodeURIComponent(address);
    } catch {
      return null;
    }
    return /^[^\s@<>,;"']{1,64}@[^\s@<>,;"']{1,255}$/.test(address) ? { kind: "mail", target: address, host: address, own: [] } : null;
  }
  if (!/^https?:/i.test(written)) return null;
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return null;
  const own: string[] = [];
  if (url.username || url.password) own.push(`The address is written to look like “${decodeName(url.username)}”, but goes to ${url.hostname}.`);
  if (/(^|\.)xn--/.test(url.hostname)) own.push("The site’s name uses unusual letters, which can be made to look like another site’s.");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) || url.hostname.startsWith("[")) own.push("It goes to a bare number instead of a named site.");
  if (url.port) own.push("It uses an unusual port.");
  // Without the name and password part, which is only ever there to mislead.
  url.username = "";
  url.password = "";
  return { kind: "web", target: url.href, host: url.hostname, own };
}

function decodeName(name: string): string {
  try {
    return decodeURIComponent(name).slice(0, 80);
  } catch {
    return name.slice(0, 80);
  }
}

/** Reasons to look twice at a link that shows this text. */
export function linkWarnings(target: LinkTarget, text: string): string[] {
  const claimed = claimedHost(text);
  const real = target.kind === "mail" ? target.host.split("@")[1]!.toLowerCase() : target.host;
  if (!claimed || related(wireName(claimed), real)) return target.own;
  return [`It says ${claimed}, but goes to ${real}.`, ...target.own];
}
