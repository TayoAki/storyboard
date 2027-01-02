import type { Article } from "./types";

export const CONTROL: Article[] = [
  {
    slug: "review-queue", title: "Approve or reject what is waiting", topic: "control",
    summary: "Read what would happen, change the words if you like, then approve or reject. Nothing runs until you do.",
    words: "approval pending waiting approve reject confirm queue edit",
    screens: [{ href: "/review", label: "Review queue" }],
    body: `
The number beside [Review queue](/review) in the sidebar shows how many things are waiting.

## Why something waits

- It would send an email the rule may not send by itself.
- The AI was not sure enough.
- The rule is set to “Ask me first”.
- A safety check failed, for example because the sender could be forged.

Each card gives its own reason.

## Decide

- **Approve** runs it. For an email, you see the recipient and the text once more before it goes.
- **Edit** changes the text first, or a label the AI wrote. You cannot change who receives an email, because that was checked.
- **Reject** means it does not run. The email stays as it is.

Select several to decide together. Group them by rule or by sender to go faster.

## Good to know

Things wait until you decide. There is no time limit. An approved label or draft can be undone from [Activity](/). An email that was sent cannot.
`,
    related: ["trust-levels", "notifications", "ai-confidence"],
  },
  {
    slug: "activity-and-undo", title: "See what was done, and undo it", topic: "control",
    summary: "Activity lists every email the app looked at, with the reason. Most things have an Undo button.",
    words: "undo revert reverse history log why archived restore back inbox mistake wrong rule correct fix",
    screens: [{ href: "/activity", label: "Activity" }],
    body: `
[Today](/) is the first screen after you sign in: what waits for you, what is new and what was done. [Activity](/activity) has the full record. For each email you see which rule matched, how it was decided, what was done and whether it worked.

## Undo

- Press “Undo” beside an action, or open the email to undo everything done to it at once.
- The email goes back the way it was: in the inbox, label off, star gone, draft removed.
- Tick “Only emails with something I can undo” to find them.

There is no deadline. Undo works for as long as the app has the record of what it did.

## Wrong choice?

Press “Wrong choice?” under an email, or in [Activity](/activity), and pick the rule that fits, or “No rule”. The app takes back what the wrong rule did and does what the right one asks.

Then choose how far it goes: every email from that sender, everyone at their company, or only this email. You see what changes in your rules before you press “Put it right”. An email the right rule wants to send waits for you in the [Review queue](/review).

Changed your mind? Press “Wrong choice?” again.

## What cannot be undone

An email that was sent. It is marked “Sent, cannot be undone”. A notification to Slack or Telegram cannot be taken back either.

## Why did this happen?

Open the email. You see each step in order, what the AI said and how sure it was. To look at every rule in turn, use [Explain an email](/rules/explain).

Bulk changes have their own undo: a cleanup on its page, and archived senders on the Bulk unsubscribe screen.
`,
    related: ["when-something-fails", "rule-did-not-match", "clean-up-old-mail"],
  },
  {
    slug: "ai-confidence", title: "How sure the AI must be", topic: "control",
    summary: "Below a level you set, whatever the AI decided waits for your approval instead of running.",
    words: "threshold confidence percent accuracy mistakes strict automation",
    screens: [{ href: "/settings?tab=automation", label: "Automation settings" }],
    body: `
When the AI picks a rule, it also says how sure it is. If that is below your level, the rule’s actions go to the [review queue](/review).

The usual level is 0.7. You can choose from 0.5 to 0.95 in [Settings](/settings?tab=automation).

- **Raise it** if the AI files email under the wrong rule. More will wait for you.
- **Lower it** if you always approve what waits. More will run by itself, and can still be undone.

Rules with fixed conditions are not affected. Whatever the level, a rule the AI chose does not send email without you, unless you turn on [auto mode](/help/trust-levels).

## Being sure is not being right

In our own test, answers of 90% or more were right 142 of 153 times. Between 80% and 90%, only 15 of 29 were. There were none from 50% to 70%, so moving the level around there changed nothing. [All results](/accuracy)
`,
    related: ["trust-levels", "review-queue", "insights-and-usage"],
  },
  {
    slug: "assistant-in-slack", title: "Ask the assistant in Slack", topic: "control",
    summary: "Connect your Slack account and ask about your mail there, with the same buttons as in the app.",
    words: "slack bot chat message mention workspace connect code assistant teams",
    screens: [{ href: "/channels/slack", label: "Assistant in Slack" }],
    body: `
## Connect

1. Open [Assistant in Slack](/channels/slack) and press “Add to Slack”.
2. Allow it on the page of Slack that opens.
3. Find the app in Slack and write to it.

If a colleague has added it to your workspace already, press “Get a code” instead and send the code to the app in a private message. Show the code to nobody.

Everybody connects their own account. The assistant answers each person about their own mailbox only.

## Ask

Write as you would on the [Chat](/assistant) screen: “what needs an answer?”, “archive the newsletters”, “tell Ana that Friday works”. To go on with a subject, answer in the same thread.

When something should change, a card with a button appears. Nothing happens until you press it. An email is saved as a draft, and you send it from the app.

If you mention the assistant in a channel, only you see its answer.

Your chats in Slack are also under “Earlier chats” in the app, where you can go on with them.

## Good to know

- Your answers are then in Slack too, and Slack keeps them by the rules of your workspace.
- Answers count towards the month’s limit of your plan, like those in the app.
- Press “Disconnect” to stop. Your chats stay in the app.
`,
    related: ["assistant-in-teams", "assistant-in-telegram", "notifications", "plans-and-billing"],
  },
  {
    slug: "assistant-in-teams", title: "Ask the assistant in Microsoft Teams", topic: "control",
    summary: "Write to it in the chat you have with yourself in Teams, and it answers about your mail.",
    words: "microsoft teams bot chat message assistant office 365 work",
    screens: [{ href: "/channels/teams", label: "Assistant in Teams" }],
    body: `
## Connect

1. Open [Assistant in Teams](/channels/teams) and press “Connect Microsoft Teams”. Sign in with the account of your work or school.
2. Switch on “Answer me in Teams”.
3. In Teams, open the chat with yourself: it has your own name, with “(You)” behind it. The assistant says hello there.

Your company may have to allow the connection first. Microsoft then says so when you sign in.

## Ask

Start with the word Inbox: “Inbox, what needs an answer?”, “Inbox, archive the newsletters”, “Inbox, tell Ana that Friday works”. For ten minutes after that you can go on without the word. Your other notes in that chat are left alone.

If you keep no notes there, choose “Everything I write there”.

When something should change, it shows you first what it is. Answer yes or no. When there are several, add the number: “yes 2”. Only these words count, and nothing happens without them. An email is saved as a draft, and you send it from the app.

Write “Inbox, new” to start a new conversation. Your chats in Teams are also under “Earlier chats” in the app.

## How fast it answers

Microsoft can tell the app when you write something, but does not allow that for every account. Without it, the app looks every five minutes, and every few seconds while you are talking. The page says which of the two it is for you.

## Good to know

- It reads and writes only in the chat with yourself. Nobody else sees it, and it stays out of your other chats and channels.
- To find what is meant for it, the app reads that whole chat. Notes that are not for it are not kept.
- Your questions and its answers are then in Teams too, and your company’s rules for Teams apply to them.
- Teams is connected through Composio, which passes the messages on.
- Answers count towards the month’s limit of your plan.
- To stop, switch it off on the same page.
`,
    related: ["assistant-in-slack", "assistant-in-telegram", "plans-and-billing"],
  },
  {
    slug: "assistant-in-telegram", title: "Ask the assistant in Telegram", topic: "control",
    summary: "Write to your own Telegram bot, or send it a voice message, and it answers about your mail.",
    words: "telegram bot chat message voice speak talk phone assistant",
    screens: [{ href: "/channels/new", label: "Add a channel" }],
    body: `
## Connect

1. Open [Add a channel](/channels/new) and choose Telegram.
2. Follow the steps to make a bot, and paste its token.
3. Send the bot the code the app shows you.

If you have connected a bot for notifications already, there is nothing to do: write to it. The assistant needs a public https address for this installation. The page of the channel says when that is missing.

## Ask

Write as you would on the [Chat](/assistant) screen: “what needs an answer?”, “archive the newsletters”, “tell Ana that Friday works”. Or hold the microphone in Telegram and say it, for up to two minutes. You see the words it understood, and then the answer.

When something should change, a card with a button appears. Nothing happens until you press it. An email is saved as a draft, and you send it from the app.

Send /new to start a new conversation. After six quiet hours that happens by itself. Your chats in Telegram are also under “Earlier chats” in the app.

## Good to know

- The bot answers only the private chat that sent the code. It says nothing in groups and nothing to others.
- Your questions and its answers are then in Telegram too.
- Answers count towards the month’s limit of your plan, and voice messages need a plan with talking to the app.
- To stop, remove the channel. Your chats stay in the app.
`,
    related: ["assistant-in-slack", "notifications", "voice"],
  },
  {
    slug: "notifications", title: "Be told in Slack or Telegram", topic: "control",
    summary: "Connect your own Slack address or Telegram bot to hear about approvals, chosen emails, late replies and tasks.",
    words: "alert message bot webhook channel quiet hours phone push notify",
    screens: [{ href: "/channels/new", label: "Add a channel" }, { href: "/notifications", label: "Notifications" }],
    body: `
To be told on your phone or computer itself, see [The app on your phone](/help/on-your-phone).

Messages carry the sender, the subject and the reason. They never carry the text of an email you received. A task reminder carries the title of the task.

## Slack

1. Open [Add a channel](/channels/new) and choose Slack.
2. In Slack, create an app for your workspace and turn on “Incoming Webhooks”.
3. Copy the webhook address, paste it, and press “Connect”.

Slack can only receive messages. To approve something, follow the link to the review page.

## Telegram

1. In Telegram, write to @BotFather and send /newbot.
2. Paste the token it gives you.
3. Send your bot the code the app shows you, so that it writes only to you.

If this installation has a public https address, messages about a single item have Approve and Reject buttons, and you can [ask the assistant](/help/assistant-in-telegram) there too.

## What to be told

- Things waiting for approval, at once or gathered together: [Notifications](/notifications).
- Emails from rules you choose: open the channel and switch those rules on.
- Conversations that have waited too long: [Reminders](/replies/reminders).
- Tasks with a reminder: choose the channel in [Task settings](/tasks/settings).

Set quiet hours to hold messages back. They arrive together afterwards.

## If you cannot save a channel

This installation needs an encryption key first. The page says so. Then press “Send a test” to check it.
`,
    related: ["on-your-phone", "review-queue", "reminders", "digests"],
  },
  {
    slug: "on-your-phone", title: "The app on your phone", topic: "control",
    summary: "Add it to your home screen, and get a notification when something needs you.",
    words: "mobile iphone ipad android install home screen pwa push notification phone application download store offline",
    screens: [{ href: "/phone", label: "On your phone" }, { href: "/notifications", label: "Notifications" }],
    body: `
There is nothing to download from a store. You add the app from your phone’s browser, and it then has an icon and a window of its own.

## Install it

Open [On your phone](/phone) on your computer and scan the code, or open the same page on the phone.

- **iPhone and iPad:** in Safari, press the Share button and choose “Add to Home Screen”.
- **Android:** in Chrome, press “Install”, or choose it in the browser’s menu.

On a computer with Chrome or Edge you can install it too.

## Notifications

1. Open the app on the device that should tell you. On an iPhone or iPad, open it from the home screen: Apple allows notifications only there.
2. Under [On your phone](/phone), turn on “On this device” and allow it when the phone asks.
3. Press “Send a test”.

Then choose what to be told: “When something waits for your approval”, and new emails by rule. A notification carries the sender, the subject and why, never the text of an email. It is encrypted for your device, so Google, Apple or Mozilla, who deliver it, cannot read it.

All your devices get the same. Quiet hours and the most messages in an hour count for them too: see [Notifications](/notifications). Each mailbox is turned on by itself.

## Stop them

Turn the switch off, or press “Turn off” beside another device. Signing out stops them on that device, and so does ending its session under [Signed-in devices](/accounts/sessions).

## Without a connection

The app needs the internet. It keeps no mail on the phone, so a lost phone holds none.
`,
    related: ["notifications", "review-queue"],
  },
];
