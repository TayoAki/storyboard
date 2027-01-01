import { isPublicMailDomain } from "./cold-email";
import { parseListUnsubscribe } from "./headers";
import { senderDomain, unsubscribeHost } from "./unsubscribe";

/**
 * How a sender can be unsubscribed from, best first:
 * - one_click: their header says a single request does it (RFC 8058). The app sends it.
 * - email: their header names an address to write to (RFC 2369). The app writes to it.
 * - page: there is only a page. A person finishes there; the app never opens it.
 * - none: nothing to ask. Their mail can still be kept out of the inbox.
 */
export type UnsubscribeWay = "one_click" | "email" | "page" | "none";

export type UnsubscribeOffer = { url: string | null; oneClick: boolean; mailto: string | null };

export function unsubscribeWay(offer: UnsubscribeOffer, ownEmail: string): UnsubscribeWay {
  const host = unsubscribeHost(offer.url);
  if (offer.oneClick && host) return "one_click";
  if (unsubscribeEmail(offer.mailto, ownEmail)) return "email";
  return host ? "page" : "none";
}

/** Exactly what RFC 8058 asks for. */
export const ONE_CLICK_BODY = "List-Unsubscribe=One-Click";

export const UNSUBSCRIBE_TEXT = "Please take this address off your mailing list.";

/**
 * The email that unsubscribes. The header comes from the sender, so it may
 * not decide much: the text is always ours, the subject is cut to one short
 * line, and people are never written to (a public mail service, or someone at
 * the owner's own company). Null when the address may not be used.
 */
export function unsubscribeEmail(mailto: string | null | undefined, ownEmail: string): { to: string; subject: string; body: string } | null {
  const entry = parseListUnsubscribe(mailto ? `<${mailto}>` : null).mailto;
  if (!entry) return null;
  const [address, query = ""] = entry.slice("mailto:".length).split("?", 2) as [string, string?];
  let to: string;
  try {
    to = decodeURIComponent(address).trim().toLowerCase();
  } catch {
    return null;
  }
  const domain = senderDomain(to);
  if (/[\s,;<>"]/.test(to) || isPublicMailDomain(domain) || domain === senderDomain(ownEmail)) return null;
  const asked = new URLSearchParams(query.replace(/\+/g, "%2B")).get("subject") ?? "";
  const subject = asked.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 200);
  return { to, subject: subject || "unsubscribe", body: UNSUBSCRIBE_TEXT };
}
