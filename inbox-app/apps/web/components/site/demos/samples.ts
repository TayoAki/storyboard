import type { Message, MessageHeaders, PolicyContext, Rule } from "@app/core";

/** Invented people and emails on reserved domains, shared by the examples on the public site. */
export const YOU = "you@yourcompany.test";
export const NOW = new Date("2027-03-10T10:00:00Z");

let count = 0;
export function email(input: { from: string; name?: string; subject: string; body?: string; headers?: MessageHeaders; authPass?: boolean }): Message {
  count += 1;
  return {
    id: `sample_${count}`, threadId: `sample_${count}`, from: { email: input.from, name: input.name }, to: [YOU], subject: input.subject, bodyText: input.body ?? "",
    receivedAt: NOW, isOutbound: false, authPass: input.authPass ?? true, headers: input.headers ?? {},
  };
}

export const rule = (input: Partial<Rule> & Pick<Rule, "id" | "name">): Rule => ({
  enabled: true, kind: "standard", instructions: null, conditions: {}, matchMode: "all", trustLevel: "auto_reversible", actions: [], leadSource: null, position: 0, ...input,
});

export const POLICY: PolicyContext = { confidenceThreshold: 0.7, leadsSentToday: 0, leadAlreadyContacted: false };

export const INBOX: Message[] = [
  email({ from: "billing@papertrail.example", name: "Papertrail Supplies", subject: "Your receipt for order 4821", body: "Thanks for your order. Total paid: 42.00" }),
  email({ from: "sam@ferngate.example", name: "Sam Okoro", subject: "Question about your last invoice", body: "Could you split the second line into two?" }),
  email({ from: "orders@brightleaf.example", name: "Brightleaf", subject: "Order confirmation 2207", body: "We are packing your seedlings." }),
  email({ from: "hello@fieldnotes.example", name: "Field Notes Weekly", subject: "Six ways to use a small window", body: "This week in small gardens. Unsubscribe: https://fieldnotes.example/unsubscribe", headers: { listId: "weekly.fieldnotes.example", listUnsubscribe: { url: "https://fieldnotes.example/unsubscribe" } } }),
  email({ from: "ines@harbourline.example", name: "Ines Duarte", subject: "Can you quote for the terrace?", body: "We would like planters along the whole wall. When could you visit?" }),
  email({ from: "no-reply@parcelpost.example", name: "Parcelpost", subject: "Your parcel arrives today", body: "Between 13:00 and 15:00.", headers: { autoSubmitted: "auto-generated" } }),
  email({ from: "accounts@tallowbank.example", name: "Tallow Bank", subject: "Your statement is ready", body: "Sign in to see your March statement." }),
];

export const nameOf = (message: Message) => message.from.name ?? message.from.email;
