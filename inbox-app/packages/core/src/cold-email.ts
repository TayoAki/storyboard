import { isAutoReply, isListMail } from "./headers";
import type { Message } from "./types";
import { senderDomain } from "./unsubscribe";

/** What the app knows about a sender before any model is asked. */
export type ColdFacts = {
  ownerEmail: string;
  /** The user said mail from this address is not cold. */
  allowed: boolean;
  /** The user kept this sender, on the senders screen. */
  kept: boolean;
  /** The category the user, or one of the user's rules, gave the sender. An AI's guess does not count. */
  category: string | null;
  /** An address the user has written to: the sender, or somebody else at the same company. */
  writtenTo: string | null;
  /** A no-reply style address, where nobody reads an answer. */
  automatedAddress: boolean;
  /** One of the user's lead rules trusts this address: mail from it reports leads. */
  sendsLeads?: boolean;
};

export type ColdExclusion = { code: "allowed" | "colleague" | "list" | "automatic" | "kept" | "category" | "written"; reason: string };

// Free mail services: two people there have nothing to do with each other.
const PUBLIC_DOMAINS = new Set(
  ("gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com rocketmail.com icloud.com me.com mac.com aol.com " +
    "proton.me protonmail.com pm.me gmx.com gmx.net gmx.de gmx.at gmx.ch web.de t-online.de freenet.de mail.com mail.ru yandex.ru yandex.com qq.com 163.com 126.com " +
    "zoho.com fastmail.com hey.com tutanota.com tuta.io orange.fr free.fr laposte.net sfr.fr wanadoo.fr libero.it virgilio.it tiscali.it uol.com.br bol.com.br " +
    "terra.com.br naver.com daum.net rediffmail.com comcast.net verizon.net att.net sbcglobal.net cox.net btinternet.com sky.com ntlworld.com bigpond.com " +
    "optusnet.com.au shaw.ca rogers.com sympatico.ca telus.net bluewin.ch ziggo.nl kpnmail.nl planet.nl seznam.cz wp.pl o2.pl onet.pl interia.pl").split(" "),
);
// Yahoo, Hotmail, Outlook and Live also exist per country: yahoo.co.uk, hotmail.fr.
const PUBLIC_PATTERN = /^(yahoo|hotmail|outlook|live)\.(co\.)?[a-z]{2,3}(\.[a-z]{2})?$/;

/** True for a mail service anyone can sign up to, where a shared domain says nothing. */
export const isPublicMailDomain = (domain: string): boolean => PUBLIC_DOMAINS.has(domain.toLowerCase()) || PUBLIC_PATTERN.test(domain.toLowerCase());

/** The company domain two addresses share, or null when they do not (or it is a public mail service). */
export function sharedCompanyDomain(a: string, b: string): string | null {
  const domain = senderDomain(a);
  return domain && domain === senderDomain(b) && !isPublicMailDomain(domain) ? domain : null;
}

/** Headers and address alone: checked first because they need no lookup. */
export function coldExclusionFromMessage(message: Message, ownerEmail: string): ColdExclusion | null {
  if (isAutoReply(message)) return { code: "automatic", reason: "It is an automatic reply, not somebody writing to you" };
  if (isListMail(message)) return { code: "list", reason: "It is list mail: the sender declared it a mailing" };
  if (message.from.email.trim().toLowerCase() === ownerEmail.trim().toLowerCase()) return { code: "colleague", reason: "It is from your own address" };
  const company = sharedCompanyDomain(message.from.email, ownerEmail);
  return company ? { code: "colleague", reason: `They write from your own company, ${company}` } : null;
}

/**
 * Why an email cannot be cold, or null when that is still open. Anything the
 * user has done with the sender settles it: only strangers are ever judged.
 */
export function coldExclusion(message: Message, facts: ColdFacts): ColdExclusion | null {
  if (facts.allowed) return { code: "allowed", reason: "You said mail from this sender is not cold" };
  if (facts.sendsLeads) return { code: "allowed", reason: "One of your lead rules trusts this address" };
  const own = coldExclusionFromMessage(message, facts.ownerEmail);
  if (own) return own;
  if (facts.kept) return { code: "kept", reason: "You chose to keep this sender" };
  if (facts.category) return { code: "category", reason: `They are in your category “${facts.category}”` };
  if (facts.writtenTo) {
    const same = facts.writtenTo.toLowerCase() === message.from.email.trim().toLowerCase();
    return { code: "written", reason: same ? "You have written to them before" : `You have written to ${facts.writtenTo}, at the same company` };
  }
  return facts.automatedAddress ? { code: "automatic", reason: "It comes from an automated address, not from a person" } : null;
}

export type ColdTally = { cold: number; notCold: number; wronglyCold: number; missed: number };

/** How often the AI was right, going only by what the user corrected. Null until it has judged something. */
export function coldAccuracy({ cold, notCold, wronglyCold, missed }: ColdTally): { share: number; right: number; total: number } | null {
  const total = cold + notCold;
  if (total === 0) return null;
  const right = Math.max(0, total - wronglyCold - missed);
  return { share: right / total, right, total };
}
