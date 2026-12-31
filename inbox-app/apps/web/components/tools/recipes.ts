import type { WebhookEvent } from "@app/core";

/** Worked examples, by what they start from. Plain content: a recipe fills in a form, and never connects or sends anything itself. */
export type Recipe = {
  slug: string; title: string; summary: string;
  /** What it needs: a tool to call, a program that listens, or another AI tool that looks in here. */
  kind: "tool" | "webhook" | "server";
  needs: string; steps: string[]; care: string;
  /** For a tool: what to ask for, field by field, in the reader's own tool. */
  values?: { field: string; from: string }[];
  step?: string; events?: WebhookEvent[];
};

export const RECIPE_KIND = { tool: "Use a tool in a rule", webhook: "Tell another program", server: "Let another AI tool look" } as const;

export const RECIPES: Recipe[] = [
  {
    slug: "card-for-a-lead", kind: "tool", title: "A card for every new lead", summary: "When a rule spots somebody who wants to buy, add a card to your board with who they are and what they want.",
    needs: "A board or to-do tool that offers a tool server, and a rule that recognises your leads.", step: "Card for a new lead",
    values: [{ field: "Title", from: "The subject" }, { field: "Notes", from: "Let the AI write it: “what the person wants, in one sentence”" }, { field: "List or column", from: "The same every time, such as “New”" }],
    steps: ["Connect your board under Connections and allow the tool that adds a card.", "Make a step from it with the values above.", "In your lead rule, choose “Use a connected tool” and pick the step.", "When the next lead comes in, read the card under Waiting and approve it."],
    care: "The subject is written by the sender. It is cut to 200 characters and you see it before it goes anywhere.",
  },
  {
    slug: "write-down-an-expense", kind: "tool", title: "Write down an expense", summary: "Turn a receipt into a line in your cash book, with the amount read from the email.",
    needs: "A bookkeeping tool with a tool server, and a rule for receipts.", step: "Write down an expense",
    values: [{ field: "Supplier", from: "The sender’s name" }, { field: "Amount", from: "Let the AI write it: “the total amount, as a plain number”" }, { field: "Date", from: "When the email came in" }],
    steps: ["Connect the bookkeeping tool and allow the one tool that adds an expense. Leave the ones that change or delete things alone.", "Make the step.", "Add it to your receipts rule.", "Compare the amount with the receipt before you approve."],
    care: "The AI can misread a number. That is what the approval is for: check it against the email.",
  },
  {
    slug: "note-to-the-team", kind: "tool", title: "A note where the team works", summary: "Post a short line in your team’s chat when something needs more than one person.",
    needs: "A chat tool with a tool server. For messages only to you, Channels is simpler.", step: "Note to the team",
    values: [{ field: "Channel", from: "The same every time" }, { field: "Text", from: "Let the AI write it: “what happened and what is needed, in one sentence”" }],
    steps: ["Connect the chat tool and allow the tool that posts a message.", "Make the step with a fixed channel, so a message can only go to one place.", "Use it in a narrow rule. Every message waits for you, so a broad rule means a lot of approving."],
    care: "Other people will read this. The email’s text is never passed on, only the sentence you see.",
  },
  {
    slug: "look-up-a-customer", kind: "tool", title: "Look somebody up before you answer", summary: "Ask your customer list about the sender, and read the answer next to the email.",
    needs: "A customer tool with a search.", step: "Look up the sender",
    values: [{ field: "Search words", from: "The sender’s address" }],
    steps: ["Connect the customer tool and allow only its search.", "Make the step with the sender’s address as the search words.", "Add it to a rule for mail from customers.", "Approve the lookup, then open the call to read what came back."],
    care: "The answer is shown to you as text. It is not given to the AI that writes drafts.",
  },
  {
    slug: "dashboard-of-matches", kind: "webhook", title: "Count matches on your own dashboard", summary: "Get a small signed message each time a rule matches, and count them wherever you like.",
    needs: "A program of yours at a public https address.", events: ["email.matched"],
    steps: ["Make a webhook with the event “A rule matched an email”.", "Copy the signing key into your program and check the signature of every message.", "Answer with status 200 as soon as you have stored the message, and do slower work afterwards.", "Ignore a webhook-id you have seen: the same message can come twice."],
    care: "The message holds ids and the name of your rule. It never holds a subject, an address or any text.",
  },
  {
    slug: "lamp-for-approvals", kind: "webhook", title: "A lamp for things that wait", summary: "Switch something on when an action stops for your approval, and off when you have decided.",
    needs: "Something at home or in the office that can be switched through a public address.", events: ["action.waiting", "action.approved", "action.rejected"],
    steps: ["Make a webhook with the three events for waiting, approved and rejected.", "Keep a count of action ids: add one when it waits, take it away when it is decided.", "Light the lamp while the count is above zero."],
    care: "Messages can arrive out of order. Go by the ids, not by which came last.",
  },
  {
    slug: "alarm-for-failures", kind: "webhook", title: "An alarm when something fails", summary: "Send failures to the place where you already watch your other systems.",
    needs: "A monitoring service that takes webhooks, or a small program in between.", events: ["action.failed"],
    steps: ["Make a webhook with only the event for failed actions.", "Open an alert with the action id, and close it when you have looked at the Failures screen.", "Send a test to see that the alert arrives."],
    care: "If your receiver fails ten times in a row the webhook stops, and a note appears in the sidebar here.",
  },
  {
    slug: "ask-about-your-week", kind: "server", title: "Ask your AI tool about your week", summary: "Let the AI tool you already use read what your rules did, and ask it in your own words.",
    needs: "An AI tool that can connect to a tool server with a key.",
    steps: ["Make a key under API that can only read.", "Copy the settings from “Use from other AI tools”.", "Ask something like “Which rule handled the most mail this week, and what did it leave for me?”"],
    care: "It sees senders, subjects and what was done. The text of your mail is not kept here, so it cannot be read.",
  },
  {
    slug: "second-opinion", kind: "server", title: "A second opinion on unsorted mail", summary: "Let another AI tool look at what no rule matched and suggest a label. You decide.",
    needs: "The same connection as above, with proposing switched on for the key.",
    steps: ["Switch on “May propose” for the key.", "Ask: “Look at emails no rule matched and propose a label for each, with a reason.”", "Go through the review queue. Reject what does not fit."],
    care: "It can propose labels, archiving, stars, marking as read and drafts. It cannot send, approve, or change a rule.",
  },
];
export const recipeBySlug = (slug: string | undefined): Recipe | undefined => RECIPES.find((recipe) => recipe.slug === slug);
export const recipeStart = (recipe: Recipe): { href: string; label: string } =>
  recipe.kind === "tool" ? { href: `/tools/steps/new?recipe=${recipe.slug}`, label: "Make the step" } : recipe.kind === "webhook" ? { href: `/tools/webhooks/new?recipe=${recipe.slug}`, label: "Make the webhook" } : { href: "/tools/server", label: "Get the settings" };
