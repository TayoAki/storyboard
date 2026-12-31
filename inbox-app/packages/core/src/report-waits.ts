/**
 * Who had to answer whom, and how long it took. Pure: a conversation's
 * messages go in, its waits come out. The same rules are written for people on
 * the "How this is measured" page (REPORT_DEFINITIONS in report-text.ts).
 *
 * A wait has two sides:
 *   "you"   somebody wrote to you and it was your turn
 *   "them"  you wrote and it was their turn
 *
 * 1. A wait opens with the first message that asks for an answer: from a
 *    person (not a list, not a machine) to you, or from you to a person.
 *    A message that shows you only under Cc does not open one, and neither
 *    does one that plainly closes the conversation ("thanks, all sorted").
 * 2. More messages from the same side do not restart it. Time runs from the first.
 * 3. It ends with the first message going the other way between you and
 *    somebody who is part of the wait, or somebody at the same company (never
 *    for public mail services). Passing the conversation on to a third person
 *    is not an answer to the first.
 * 4. Automatic mail, in either direction, neither opens nor ends a wait.
 * 5. After 30 days without a word from the side that is waiting, its next
 *    message opens a new wait and the old one stays unanswered ("lapsed").
 * 6. A wait belongs to the conversation, however many people are in it: one
 *    answer ends it once. It is credited to the person who opened it ("you"
 *    side) or who answered ("them" side; the first addressee while it is open).
 */

export type FactKind = "person" | "list" | "automatic" | "self";
export type WaitSide = "you" | "them";

export type WaitMessage = {
  id: string;
  at: Date;
  outbound: boolean;
  kind: FactKind;
  /** Received mail: the sender's address, lower-cased. */
  person: string;
  /** Sent mail: everyone it went to, lower-cased, without the owner. */
  recipients: string[];
  /** Received mail that names the owner only under Cc. */
  ccOnly: boolean;
  /** A short sign-off with no question in it: it can end a wait, never open one. */
  closing?: boolean;
};

export type Wait = {
  side: WaitSide;
  openedId: string;
  openedAt: Date;
  /** Who it is credited to. */
  person: string;
  /** The message that ended it. Null while it is open, and for good once it lapsed. */
  replyId: string | null;
  repliedAt: Date | null;
  lapsed: boolean;
};

export const WAIT_LAPSE_MS = 30 * 24 * 3600_000;

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);

type Open = Wait & { people: Set<string>; lastAt: number };

export function conversationWaits(messages: WaitMessage[], isPublicDomain: (domain: string) => boolean): Wait[] {
  const sorted = [...messages].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out: Open[] = [];
  const open: Record<WaitSide, Open | null> = { you: null, them: null };

  const partOf = (wait: Open, people: string[]) =>
    people.find((email) => wait.people.has(email))
    ?? people.find((email) => { const domain = domainOf(email); return !isPublicDomain(domain) && [...wait.people].some((known) => domainOf(known) === domain); });

  const start = (side: WaitSide, message: WaitMessage, people: string[]) => {
    const at = message.at.getTime();
    const current = open[side];
    if (current && at - current.lastAt <= WAIT_LAPSE_MS) {
      for (const email of people) current.people.add(email);
      current.lastAt = at;
      return;
    }
    if (current) current.lapsed = true;
    open[side] = { side, openedId: message.id, openedAt: message.at, person: people[0]!, replyId: null, repliedAt: null, lapsed: false, people: new Set(people), lastAt: at };
    out.push(open[side]);
  };
  const finish = (side: WaitSide, message: WaitMessage, people: string[]) => {
    const wait = open[side];
    const by = wait && partOf(wait, people);
    if (!wait || !by) return;
    wait.replyId = message.id;
    wait.repliedAt = message.at;
    if (side === "them") wait.person = by;
    open[side] = null;
  };

  for (const message of sorted) {
    if (message.kind !== "person") continue;
    if (message.outbound) {
      if (message.recipients.length === 0) continue;
      finish("you", message, message.recipients);
      if (!message.closing) start("them", message, message.recipients);
    } else if (message.person) {
      finish("them", message, [message.person]);
      if (!message.ccOnly && !message.closing) start("you", message, [message.person]);
    }
  }
  return out.map(({ people: _people, lastAt: _lastAt, ...wait }) => wait);
}
