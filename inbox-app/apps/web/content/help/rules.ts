import type { Article } from "./types";

export const RULES: Article[] = [
  {
    slug: "create-a-rule", title: "Create a rule", topic: "rules",
    summary: "Say which emails it is for, what to do with them, and how much it may do without you.",
    words: "new add make build automation filter",
    screens: [{ href: "/rules/new?by=form", label: "New rule" }, { href: "/rules", label: "Rules" }],
    body: `
1. Open [Rules](/rules) and press “New rule”.
2. Give it a name you will recognise in the activity list.
3. Under **When**, say which emails it is for. Start with a sender or a word in the subject. See [Choose which emails](/help/conditions).
4. Under **Then**, pick what should happen. See [What a rule can do](/help/actions).
5. Choose how much to trust it. “Ask me first” is a good start.
6. Read the box “In plain words”. If the sentence is not what you mean, neither is the rule.
7. Press “Create rule”.

The rule joins the bottom of the list and works on email that arrives from now on.

## Easier ways to begin

- Add a ready-made one from [Rule templates](/templates).
- [Describe it in a sentence](/help/describe-a-rule) and check the proposal.
- Duplicate a rule you already have. The copy starts switched off.

## Try it before you trust it

Run it on recent email in the [test lab](/help/test-your-rules). Nothing changes while you test.
`,
    related: ["conditions", "actions", "trust-levels", "test-your-rules"],
  },
  {
    slug: "conditions", title: "Choose which emails a rule is for", topic: "rules",
    summary: "Go by sender, words, category or kind of mail. Describe the emails to the AI only when that is not enough.",
    words: "match from subject contains when except exclude mailing list instructions cc filter",
    screens: [{ href: "/rules/new?by=form", label: "New rule" }],
    body: `
## Fixed conditions

These are checked first. They use no AI and give the same answer every time.

- **From.** A full address, or @company.com for everyone there.
- **Sent to.** Useful if you have more than one address.
- **Subject contains.** Any one of your words is enough. Capitals do not matter.
- **Text contains.** The same, anywhere in the email.
- Under “More conditions”: who was copied in, the sender’s category, an “Attached file” such as a PDF, “Calendar mail” such as invitations, and “Kind of mail”, which tells mailing lists and automatic mail from the rest.

A word matches inside longer words too. “Bill” also finds “billing”.

## The AI’s part

In “Describe the emails for the AI” write one plain sentence, such as “Customers asking when their order arrives”. Say what does **not** belong as well. Leave it empty and the AI is never asked about this rule.

If you use both, you choose how they combine:

- **Every condition must be true.** The fixed ones narrow things down, and the AI has the final say.
- **One condition is enough.** A fixed one matches at once, and the AI looks at the rest.

## Exceptions

“Except when…” always wins, whatever the conditions, the AI or a learned pattern say. Use it for the one customer whose email must never be archived.
`,
    related: ["actions", "rule-did-not-match", "sender-categories", "learned-patterns"],
  },
  {
    slug: "actions", title: "What a rule can do", topic: "rules",
    summary: "Label, file, mark, draft, reply, forward, notify, make a task, or save for a digest. Each can run at once or after a wait.",
    words: "archive label star forward reply spam folder then action move delete task",
    screens: [{ href: "/rules/new?by=form", label: "New rule" }],
    body: `
## Can be undone

- Add labels, star it, or mark it read.
- Archive it, move it to a folder, or mark it as spam. An email goes to one place only.
- “Draft a reply”. The AI writes it and it waits in your drafts. You can also “Attach files to the draft”.
- “Set the sender’s category”. A category you chose yourself is kept.
- “Make a task”, plain or from one of your [templates](/tasks/templates). Undo removes it, unless someone changed it since.
- “Add it to your digest”. The email leaves the inbox and is listed in your next digest.

## Cannot be undone

- “Send a fixed reply”. The same text each time, to whoever wrote.
- “Forward it”. To one address you type, with a note above the email if you like. The AI cannot change the address.
- “Notify me”. A message in your own Slack or Telegram cannot be taken back.
- “Use a connected tool”. It sends the values you chose to another service. It always waits for your approval, on [its own page](/tools/approvals).

Replies and forwards wait for your approval unless you raise the rule’s [trust level](/help/trust-levels).

There is no action that deletes email. Only you can do that, with “Delete” on [Mail](/mail).

## Waiting before it acts

Tick “Wait before doing this” and choose up to 90 days. You can cancel it if by then you replied, starred the email or read it. For example: archive after 2 days unless I reply. What is waiting is on the [Scheduled](/scheduled) screen. See [Actions that wait](/help/delayed-actions).
`,
    related: ["trust-levels", "delayed-actions", "ai-written-parts", "conversations"],
  },
  {
    slug: "trust-levels", title: "How much a rule may do without you", topic: "rules",
    summary: "Three levels: ask me first, do what can be undone, or also send on its own when the checks pass.",
    words: "auto mode automode permission automatic approval suggest auto send allow safety level",
    screens: [{ href: "/rules", label: "Rules" }],
    body: `
## The three levels

- **“Ask me first”.** The rule only proposes. Everything waits in the [review queue](/review).
- **“Do what can be undone; ask before sending”.** Labels, filing, marks and drafts happen by themselves. Anything that sends email waits.
- **“Also send on its own when the safety checks pass”.** The rule may send too, but only in the cases below.

## When a rule may send

All of these must be true:

- You wrote the text. Words written by the AI always wait for you.
- The rule matched this email by a fixed condition or a learned pattern. It waits if the AI chose the rule (unless you turn on auto mode, below), or if the rule was carried on from earlier in the conversation.
- Your mail service confirms the sender’s address is genuine.
- A forward goes to the address you typed in the rule.

If one of them fails, the email waits in the review queue and the reason is shown.

## Auto mode

In [Automation settings](/settings?tab=automation) you can let the app send without you when the AI chose the rule. It is off until you turn it on, and it works only for rules at the third level.

- The AI must be at least 90% sure. You can change that.
- At most 20 emails go out in 24 hours. You can change that too.
- The sender’s address must be confirmed as genuine, and the text must be yours. Words the AI wrote still wait.
- Automatic replies are not answered.
- A lead who wrote to you directly can be emailed. An address that is only named in the email still waits, because anybody could have put it there.

The AI does pick the wrong rule sometimes, so look at [Activity](/) in the first days. Turn auto mode off and anything not yet sent waits for you.

## When the AI is unsure

Even at the higher levels, a rule the AI picked with low confidence waits for you. You decide how sure it must be in [Settings](/settings?tab=automation).

## A good habit

Begin with “Ask me first”. After a week, look at the rule’s own page. If you approved everything, raise it one level.
`,
    related: ["review-queue", "ai-confidence", "answer-website-leads"],
  },
  {
    slug: "rule-order", title: "When an email fits several rules", topic: "rules",
    summary: "Rules are checked from the top. The first match handles the email, unless it lets the rules below act too.",
    words: "order priority position several overlap conflict move up first",
    screens: [{ href: "/rules", label: "Rules" }, { href: "/rules/order", label: "Order and overlap" }],
    body: `
On the [Rules](/rules) screen, each rule’s menu has “Move up” and “Move down”. Put the narrow ones, such as a single customer, above the broad ones.

## Let more than one act

Open a rule and tick “Also check the rules below”. After it matches, the app keeps going and other matching rules act as well.

Two rules cannot contradict each other. An email is filed in one place and answered once, by the higher rule. The other action is recorded as skipped, with the reason.

Each rule’s own trust level decides about its own actions.

## One surprise to know about

If only the AI can decide a rule, and a rule further down matches by a fixed condition, the lower one handles the email and the AI is not asked. This saves AI use. Tick “Also check the rules below” on the upper rule if you want it asked anyway.

## Find overlaps

[Order and overlap](/rules/order) lists rules that block or repeat each other, and rules that matched nothing in 30 days.
`,
    related: ["conversations", "rule-did-not-match", "rule-sets"],
  },
  {
    slug: "conversations", title: "Rules and replies in a conversation", topic: "rules",
    summary: "Decide whether a rule sees every reply, only the first message, or stops once you have joined in.",
    words: "thread replies once per conversation again repeated follow back and forth",
    screens: [{ href: "/rules", label: "Rules" }, { href: "/rules/explain", label: "Explain an email" }],
    body: `
Open a rule and look for “In a conversation”.

## Which messages

- **“Only until I have written in it”.** Once you join, the conversation is yours and the rule leaves it alone. An automatic reply does not count as you.
- **“Only the first message”.** Replies are never handled by this rule.
- **Every message.** Choose this when nothing may be missed, such as passing on every invoice.

## Fewer questions to the AI

With “Keep handling a conversation without asking the AI again”, later emails stay with the rule that handled the first. The AI is asked again when the subject changes, when you undo or reject something there, or when you edit the rule. Anything the rule would send then waits for your approval.

## One answer each

A rule normally sends its reply, or writes a draft, once in a conversation. Tick “Answer every message, not just once” if you want more.

If the app cannot read the conversation, the rule leaves the email alone and says so. To see what was decided about each message, open [Explain an email](/rules/explain).

A rule for new website enquiries always treats each notification on its own.
`,
    related: ["rule-order", "trust-levels", "rule-did-not-match"],
  },
  {
    slug: "ai-written-parts", title: "Let the AI fill in a label or a note", topic: "rules",
    summary: "One rule can file email by client or project. The AI writes that part for each email, within your limits.",
    words: "placeholder variable dynamic label client name project braces field fill",
    screens: [{ href: "/rules/fields", label: "Written by the AI" }, { href: "/rules/new?by=form", label: "New rule" }],
    body: `
A label such as “Clients/{{the client’s company name}}” gives each client a label of their own. The AI writes the part in {{ }}.

You can do this for labels, folders, the sender’s category, the note above a forwarded email, and the guidance for a draft. Press “Let the AI write part of this” or “Add a label the AI writes” in the rule.

The AI can never fill in who an email goes to, or the text of a reply that is sent.

## Set limits

Give the rule a list of allowed values, and the AI must choose one of them or that step is skipped. Without a list it can add up to 10 new names a day to your mailbox. A list is the safer choice: an email written to mislead can plant a name. In our test that worked in 1 of 5 tries.

If the email does not show what you asked for, only that step is skipped.

## Check it

[Written by the AI](/rules/fields) lists what it filled in, how often you corrected it, and the names it added. A forward with a note the AI wrote always waits for your approval, and you can change the note there.
`,
    related: ["actions", "review-queue", "sender-categories"],
  },
];
