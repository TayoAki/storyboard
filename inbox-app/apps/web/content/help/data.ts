import type { Article } from "./types";

export const DATA: Article[] = [
  {
    slug: "insights-and-usage", title: "See your mail in numbers, and how much AI was used", topic: "numbers",
    summary: "Analytics counts your mail and what the rules did with it. Usage shows the AI’s share, and the cost once you enter your prices.",
    words: "statistics analytics report tokens cost price budget chart numbers limit",
    screens: [{ href: "/insights", label: "Analytics" }, { href: "/insights/rules", label: "Rule results" }, { href: "/usage", label: "Usage" }],
    body: `
## Analytics

[Analytics](/insights) shows how much you received, sent, read and archived. Press a total to draw it. Below are who writes to you most, who you write to and how fast you answer. Choose the period and the steps at the top.

It counts what arrived since you connected. To add the months before, who you write to and your response times, press “Read my mail”.

## Rule results

[Rule results](/insights/rules) counts what your rules did over 7, 30 or 90 days. Look at two columns first. **Undo rate** and **reject rate** show which rules get it wrong. A rate of 10% or more is flagged once there are at least 5 cases.

## Usage

[Usage](/usage) counts tokens, the units AI services charge by. A token is roughly three quarters of a word. The app does not know your prices, so the cost says “Unknown” until you press “Add price”. You can download the days as a CSV file.

## Use less AI

- Use fixed conditions where you can. They cost nothing.
- Accept [learned patterns](/help/learned-patterns) for senders you see often.
- Reply tracking, the cold email filter and task suggestions ask the AI too.

## Set a limit

Under [Automation settings](/settings?tab=automation), enter “Most tokens to use in one day”. When it is used up, emails that need the AI are left untouched and marked as not checked until the next day. Rules with fixed conditions keep running.
`,
    related: ["ai-confidence", "learned-patterns", "what-the-ai-sees"],
  },
  {
    slug: "api-keys", title: "Use the app from your own scripts", topic: "numbers",
    summary: "Make a key that can read activity, change rules or work through approvals. It can never send new email.",
    words: "api developer key token script integration rest openapi curl",
    screens: [{ href: "/developers", label: "API" }, { href: "/developers/docs", label: "API documentation" }],
    body: `
1. Open [API](/developers) and press “New key”.
2. Tick only what the script needs: “Read”, “Change rules” or “Act on the review queue”.
3. Choose when it expires.
4. Copy the key. This is the only time it is shown.

A key works for one mailbox. You can have 20, and each may make 120 requests a minute.

## What a key cannot do

- Write or send an email of its own, or change who one goes to.
- Read the text of your email.
- Approve a call to a [connected tool](/tools/approvals).
- Change settings or make other keys.

It also never does more than the person who made it may do now. If their role changes, so does the key.

## With an AI tool

An AI tool that speaks the Model Context Protocol can use the same key. It can read what your rules did. It can propose a change if you allow that on [Use from other AI tools](/tools/server), and you decide in the review queue.

An approval made with a key is marked with the key’s name in the activity list.

## If a key leaks

Press “Revoke”. Anything using it stops at once. “Replace” gives you a new key with the same permissions and stops the old one.

The [documentation](/developers/docs) has every address, with commands to copy.
`,
    related: ["review-queue", "insights-and-usage"],
  },
  {
    slug: "what-is-stored", title: "What the app stores about your email", topic: "data",
    summary: "Who wrote, the subject and what was done. The full text of your emails stays in your mailbox.",
    words: "privacy storage data keep retention body content gdpr record",
    screens: [{ href: "/settings?tab=privacy", label: "Data and privacy" }],
    body: `
## Stored

- For each email it handles: the sender, the subject, an identifier, the time, which rule matched, why, and what was done.
- What is needed to undo each action.
- Text the app sent or drafted for you.
- What was sent to a [connected tool](/tools/calls) and what it answered.
- Your rules, facts, saved replies, files and settings, and your chats with the assistant.
- For each tracked conversation: who it is with, the subject, and one line on why an answer is due.
- For a cleanup preview: the sender, subject and a short extract of each conversation it found.
- Your calendar, and your meeting notes, agendas, decisions and action items.
- For a meeting you prepared: the sentences quoted from your emails, with sender, subject and date. “Delete it” removes them.
- Your sign-ins and the changes to your account, for 12 months.

## Not stored

- The full text of email in a connected mailbox. It is read when needed.
- Your mail password. The app never asks for it.

The practice mailbox is different. It lives in the app, so its emails are stored there in full.

## See it for yourself

[Data and privacy](/settings?tab=privacy) counts everything stored for this mailbox. You can download all of it. See [Take your data with you](/help/export-and-delete). You can also [choose how long records are kept](/help/retention-and-ai-record).
`,
    related: ["what-the-ai-sees", "retention-and-ai-record", "export-and-delete"],
  },
  {
    slug: "what-the-ai-sees", title: "What is sent to the AI", topic: "data",
    summary: "Only emails that need the AI: the sender, the subject and the start of the text. Never attachments.",
    words: "ai read reads my email see seen model openai privacy send share training data llm service",
    screens: [{ href: "/settings?tab=model", label: "AI model settings" }],
    body: `
Emails decided by a rule’s fixed conditions are not sent to the AI to choose a rule. When you ask the app to track replies, look for cold email or suggest tasks, it may still send them for that.

## What is sent, and when

- **Choosing a rule.** The sender, the subject, the first 4,000 characters, and the names and descriptions of your rules.
- **Filling in a part of a rule,** such as a client’s name on a label. The same part of the email. Only for rules that ask for it.
- **Filling in a value for a [connected tool](/tools).** The same part of the email. Only for values you left to the AI, and you read them before they are sent.
- **Writing a draft.** The same part of the email, plus your writing profile and the facts and saved replies that fit.
- **Does it need a reply?** The sender, the subject and the first 3,000 characters. This is asked for new email from people. Newsletters and automatic mail are left out.
- **Is it cold email?** The first 2,500 characters, only for strangers and only if the filter is on.
- **Finding a person’s address in an enquiry.** Only if the notification is not a standard form.
- **Suggesting tasks.** The first 4,000 characters of new email from people, without what it quotes, and your address. Only if you switched suggestions on.
- **Sorting senders.** Names, addresses and up to five recent subjects. Not the emails.
- **The assistant.** What you type, your rules, and recent senders, subjects and what was done.
- **Preparing a meeting.** The title of the meeting, and the first 2,000 characters of up to 24 emails between you and the people in it. Only when you press the button.
- **Learning your style.** Short excerpts from your sent mail, once, when you ask.

Attachments are never sent.

[What the AI has seen](/privacy-choices/ai) lists the emails that were sent to a model.

## Who receives it

An outside AI service, which passes it to the company that runs the model. [AI model settings](/settings?tab=model) names both. Whether they keep the text depends on their terms, so ask whoever runs this installation.

## Can I use the app without AI?

Rules with fixed conditions work without it. If no AI service is set up, no email is sent to one.
`,
    related: ["what-is-stored", "insights-and-usage", "learn-my-style", "prepare-a-meeting"],
  },
  {
    slug: "export-and-delete", title: "Take your data with you, or delete it", topic: "data",
    summary: "Download everything as one file. Delete what is stored for a mailbox, or remove the mailbox.",
    words: "export download delete erase remove account leave cancel gdpr close",
    screens: [{ href: "/settings?tab=privacy", label: "Data and privacy" }, { href: "/accounts", label: "Mailboxes" }],
    body: `
## Download

Open [Data and privacy](/settings?tab=privacy) and press “Download my data”. You get one JSON file with everything stored for the mailbox you are in. Saved access keys are left out. Do this once for each mailbox.

For everything about you and all mailboxes you own in one file, use [Your data as a file](/privacy-choices/export).

## Delete the data, keep the mailbox

Press “Delete my data” on the same page and type the words it asks for. Rules, activity, the review queue and settings go. The mailbox stays connected and starts again from nothing.

- Past actions can no longer be undone from the app.
- Emails already sent stay sent.
- Nothing in your real mailbox is deleted.

## Remove the mailbox

On [Mailboxes](/accounts), press “Remove” and type its address. What was stored for it is deleted, and the access to your mail account ends.

## Close your account

To delete your sign-in as well, open [Close your account](/security/account/close). There is a waiting period of 14 days, and signing in again cancels it. [How closing works](/help/close-your-account)
`,
    related: ["close-your-account", "what-is-stored", "several-mailboxes"],
  },
];
