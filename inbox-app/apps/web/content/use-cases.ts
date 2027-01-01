import type { RuleLike } from "@/components/rules/summary";

/** Situations a small business knows, and how the app handles each. Every step names a real screen. */
export type UseCase = {
  slug: string;
  title: string;
  line: string;
  situation: string;
  steps: { title: string; text: string; screen?: { href: string; label: string } }[];
  /** A rule to go with it. The page shows it in the app's own words. */
  rule?: RuleLike;
  watch: string;
  help: string[];
};

export const USE_CASES: UseCase[] = [
  {
    slug: "answer-website-enquiries",
    title: "Answer website enquiries while you are out working",
    line: "The first reply goes out at once. The real answer can wait until you are back.",
    situation: "Someone fills in the form on your website at ten in the morning. You see it at six. By then they have written to two others.",
    steps: [
      { title: "Tell the app which address your form sends from", text: "Open the last notification you received and copy the sender’s address.", screen: { href: "/rules/new?by=form", label: "New rule" } },
      { title: "Write one reply that suits everyone", text: "Thank them, say when you will answer, and ask the one question you always ask. Use {{first_name}} where their name goes." },
      { title: "Set a daily limit", text: "Pick a number a little above your busiest day. Anything past it waits for your approval." },
      { title: "Try it on the practice mailbox", text: "Send yourself the “Lead from form tool” example and read what goes out.", screen: { href: "/sandbox", label: "Sandbox inbox" } },
    ],
    rule: { kind: "lead_source", trustLevel: "auto_all", actions: [{ type: "label", params: { label: "Lead" } }, { type: "star" }], leadSource: { trustedSenders: ["forms@yourwebsite.example"], dailyCap: 15 } },
    watch: "Anyone can type someone else’s address into a form. Write a reply that does no harm if it reaches a stranger.",
    help: ["answer-website-leads", "trust-levels"],
  },
  {
    slug: "send-bills-to-your-bookkeeper",
    title: "Get every bill to your bookkeeper",
    line: "Bills are labelled and forwarded. You approve each one until you trust the rule.",
    situation: "Bills arrive from a dozen suppliers. Once a month you search for them, forward them one by one, and miss two.",
    steps: [
      { title: "List the suppliers", text: "Use their addresses, or @company.com for everyone at a company.", screen: { href: "/rules/new?by=form", label: "New rule" } },
      { title: "Add “Forward it” with your bookkeeper’s address", text: "You type the address once. The AI cannot change it." },
      { title: "Begin with “Ask me first”", text: "Each forward waits in the review queue. After a week or two, let the rule send by itself if you like.", screen: { href: "/review", label: "Review queue" } },
    ],
    rule: { conditions: { from: "billing@papertrail.example, @brightpower.example", subject: "invoice, bill" }, matchMode: "all", trustLevel: "suggest", actions: [{ type: "label", params: { label: "Bills" } }, { type: "forward", params: { to: "bookkeeper@ledgerhouse.example" } }] },
    watch: "Fake invoices are common. Even a rule that may send by itself stops and asks when the sender’s address fails the authenticity check.",
    help: ["actions", "trust-levels", "review-queue"],
  },
  {
    slug: "answer-the-same-questions",
    title: "Stop typing the same five answers",
    line: "Opening hours, prices, delivery: a draft is ready when you open the email.",
    situation: "Are you open on Saturday? Do you deliver? How much for ten? You know the answers by heart, and you type them every day.",
    steps: [
      { title: "Write down the facts once", text: "Short and exact, such as “Monday to Friday, 9:00 to 17:00”.", screen: { href: "/drafting/facts", label: "Facts" } },
      { title: "Save the answers you like", text: "When an email is about the same thing, the draft starts from your words.", screen: { href: "/drafting/replies", label: "Saved replies" } },
      { title: "Add a rule that drafts", text: "The template “Questions that need a reply” does this. It labels the email and leaves a draft.", screen: { href: "/templates", label: "Rule templates" } },
      { title: "Compare a few drafts first", text: "Paste an old email and see the reply with and without your settings.", screen: { href: "/drafting/playground", label: "Try a draft" } },
    ],
    rule: { instructions: "A customer asks a question that needs a reply from me", trustLevel: "auto_reversible", actions: [{ type: "label", params: { label: "Needs reply" } }, { type: "draft_reply", params: {} }] },
    watch: "Read every draft before you send it. The AI sometimes goes along with a price or promise the customer only claimed.",
    help: ["reply-drafts", "facts-and-saved-replies"],
  },
  {
    slug: "newsletters-once-a-week",
    title: "Read newsletters once a week, not all week",
    line: "They skip the inbox and arrive as one list on the day you choose.",
    situation: "You like some of them. You do not like them at nine on a Tuesday, between two customers.",
    steps: [
      { title: "Make a rule for mailing lists", text: "Under “More conditions”, choose “Only mailing lists and automatic mail”, then name the senders you mean.", screen: { href: "/rules/new?by=form", label: "New rule" } },
      { title: "Choose “Add it to your digest”", text: "The email leaves the inbox and waits for the next digest." },
      { title: "Set the digest for Friday", text: "Pick the day and time, and send yourself a test.", screen: { href: "/digest", label: "Digests" } },
      { title: "Drop the ones you never open", text: "See who writes most and how much of it you read, with a link to their unsubscribe page.", screen: { href: "/senders", label: "Bulk unsubscribe" } },
    ],
    rule: { conditions: { from: "@fieldnotes.example, @gardenguild.example", mailType: "bulk" }, trustLevel: "auto_reversible", actions: [{ type: "add_to_digest", params: {} }] },
    watch: "Order confirmations are automatic mail too. Name the senders, or use the test lab to see what else the rule would catch.",
    help: ["digests", "conditions", "unsubscribe-and-stop-senders"],
  },
  {
    slug: "back-from-holiday",
    title: "Come back from holiday to a short list",
    line: "Clear what no longer matters and see at once who still needs you.",
    situation: "Two weeks away, four hundred emails. Perhaps twelve of them matter.",
    steps: [
      { title: "Before you go, group your holiday rules", text: "Put them in a rule set with dates. They start and stop by themselves.", screen: { href: "/rules/sets", label: "Rule sets" } },
      { title: "When you are back, look at who waits", text: "“Needs my reply” is sorted by how long people have waited.", screen: { href: "/replies", label: "Replies" } },
      { title: "Then clear the rest", text: "Preview a cleanup for old notifications. Starred conversations and ones you replied to stay.", screen: { href: "/cleanup/conditions", label: "Clean up by condition" } },
    ],
    watch: "There is no automatic out-of-office answer yet. Set that in your own mail program.",
    help: ["rule-sets", "reply-tracking", "clean-up-old-mail"],
  },
  {
    slug: "chase-unanswered-quotes",
    title: "Follow up on quotes nobody answered",
    line: "The app remembers who has gone quiet and writes the nudge. You send it.",
    situation: "You sent the quote on Monday. By the following Thursday you have forgotten, and so have they.",
    steps: [
      { title: "Send the quote as usual", text: "Unless your email only says thanks, the conversation moves to “Waiting on them”.", screen: { href: "/replies", label: "Replies" } },
      { title: "Say how long is too long", text: "Set the days to wait. Due conversations move to the top, and you can be told in Slack or Telegram.", screen: { href: "/replies/reminders", label: "Reminders" } },
      { title: "Press “Draft a follow-up”", text: "The draft waits in your mailbox. Change it if you like, then send it." },
    ],
    watch: "These follow-ups are never sent by themselves. If nobody opens the draft, nobody is chased.",
    help: ["reply-tracking", "reminders"],
  },
];
