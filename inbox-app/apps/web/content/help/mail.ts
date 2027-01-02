import type { Article } from "./types";

export const MAIL: Article[] = [
  {
    slug: "read-and-sort-mail", title: "Read and sort your mail", topic: "mail",
    summary: "The mail screen has your inbox, search and labels, and shows what your rules did with each conversation.",
    words: "inbox search archive delete trash bin restore attachment preview pdf verification code newsletters bundle star unread thread conversation open images html formatted pictures snooze tabs focus print translate",
    screens: [{ href: "/mail", label: "Mail" }, { href: "/mail/settings", label: "Mail settings" }],
    body: `
The left side switches between Mail and Assistant. Under Mail are your inbox, your labels and, behind “More”, the other views. Type in the search box and press Enter.

An open email fills the screen. To have it beside the list instead, choose “Beside the list” under “View options”, or press **Shift+V**.

Select one or more conversations to archive, star, label or mark them. Marks on a row tell you when a rule acted on it, wants to act, or will act later.

## Newsletters in one row

Newsletters, offers and automatic notices stand together in one row of the inbox, “Newsletters and notifications”. Press it to open it. Its buttons mark all of them read or archive them all, and one undo takes that back.

What goes in is decided by the label of the email, or the [category](/senders) of its sender. Starred mail, emails with a sign-in code and anything waiting for you stay on their own. To see every email by itself, switch off “Newsletters in one row” under “View options”.

## Copy a sign-in code

When an email brings a code to sign in with, the code is on its row in the list. Press it to copy it. The open email has it at the top, with “Copy code”.

## Delete, and get it back

“Delete” moves a conversation to the trash. Press “Undo” right after, or open [Trash](/mail?view=trash) later and choose “Put back”. The app never empties the trash: your mail service does, usually after 30 days. Only you can delete. No rule or cleanup does.

## Look at a file

“Preview” shows a picture, a PDF or a text file without saving it. The arrows go to the next one. Other kinds of file can only be downloaded.

## Undo something you did by hand

Press **z**, or “Undo” on the message that comes up. Older changes are under “Recent changes” in “View options”. Each change has an Undo. Opening a conversation marks it as read. That is not listed, but “Mark unread” reverses it.

## Put a conversation aside

“Snooze” takes a conversation out of the inbox until a time you choose. It comes back sooner if somebody writes in it. [Snoozed](/mail/snoozed) lists what is waiting.

## Find and split

[Search mail](/mail/search) finds by sender, day, label, size and files, and keeps searches you use often. [Inbox tabs](/mail/tabs) split the inbox by conditions you set. [Focus](/mail/focus) shows one conversation at a time.

## Why email looks plain

Emails are shown as text at first. Choose “Show formatted” in the menu of a message to see its design. Scripts, forms and hidden parts are taken out, and links are listed below with where they really go.

Pictures from outside are not loaded until you ask. This app then fetches them for you. The sender can still tell that somebody opened the email, but not on which device or where.

Look out for two warnings. One says that the sender could not be verified. The other says that a link does not go where it seems to.

## Limits

This screen shows one mailbox at a time. [All mailboxes](/mail/all) lists the inboxes together, and opening a conversation there takes you to its mailbox.
`,
    related: ["keyboard-shortcuts", "write-and-send", "mail-labels"],
  },
  {
    slug: "write-and-send", title: "Write, undo and schedule an email", topic: "mail",
    summary: "Drafts save as you type. After you press Send you have 10 seconds to stop it, and you can send later.",
    words: "compose send later schedule undo send draft outbox attachment bcc reply forward",
    screens: [{ href: "/mail/compose", label: "Write an email" }, { href: "/mail/compose/outbox", label: "Outbox" }],
    body: `
A draft is saved as soon as it has a recipient, and then as you type.

## Before it goes

The app checks for a missing subject, an attachment you mention but did not add, and people from outside the conversation.

## Undo a send

After “Send”, the email waits 10 seconds. Press “Undo” to get the draft back. You can change this to anything from 0 to 30 seconds under “Sending options and limits”. Once the time is up, it cannot be called back.

## Send and archive

On a reply, the menu beside Send has “Send and archive”: the conversation leaves your inbox as the reply goes.

## Send later

Open the same menu. An email can wait up to 24 hours. Until then you can move or cancel it in the [Outbox](/mail/compose/outbox).

## “Needs your answer”

If sending was interrupted, the app does not know whether the email left. It does not try again by itself, because that could send it twice. Look in your Sent folder, then tell the app what you found.

## Signatures, names and time away

Under Mail settings you can keep [signatures](/mail/signatures) and the [name and address](/mail/identities) people see. A [vacation reply](/mail/vacation) answers each person once while you are away. It never answers mailing lists, robots, or senders that could not be verified.

## Limits

- Bold, italic, links and lists. Pictures go along as files, not inside the text.
- No Bcc yet.
- Up to 10 files, 15 MB together. Programs and scripts are refused.
- A forward takes the original’s files along. Remove the ones you do not want to pass on.
`,
    related: ["read-and-sort-mail", "facts-and-saved-replies", "when-something-fails"],
  },
  {
    slug: "mail-labels", title: "Use labels", topic: "mail",
    summary: "Add labels by hand or with a rule, and open one to see everything that carries it.",
    words: "tag label folder organise organize colour color",
    screens: [{ href: "/mail/labels", label: "Labels" }],
    body: `
On the [Mail](/mail) screen, press **l** on a conversation. Type a new name, or choose one you use already.

[Labels](/mail/labels) lists them all, with how many conversations carry each and how many are unread. Open one to see them.

## Labels from rules

A rule can add one or more labels. If a rule used the wrong one, press “Undo” in [Activity](/) and correct the rule.

## In Gmail and Outlook

In Gmail they are your Gmail labels. In Outlook they are your categories. A change here should show up there.
`,
    related: ["actions", "status-labels", "sender-categories"],
  },
  {
    slug: "voice", title: "Talk to the app", topic: "mail",
    summary: "Say what should happen to an email, talk instead of typing, or have your inbox read to you.",
    words: "voice speech microphone dictate dictation talk speak conversation call hands free read aloud listen command",
    screens: [{ href: "/mail/settings/voice", label: "Voice" }, { href: "/mail", label: "Mail" }],
    related: ["keyboard-shortcuts", "reply-drafts"],
    body: `
Hold the microphone button at the top, say it, and let go. Or press it once, talk, and press again. On the mail screens you can hold the key **v** instead. **Escape** cancels.

## Do something with an email

It is about the email that is open, or else the highlighted one. Say “Archive this”, “Snooze it until Monday at nine”, “Star this” or “Undo that”. Two at once work too: “Archive this and open the next one”.

Press “What can I say?” in the bar at the bottom for the list. Anything else you say goes to the assistant.

If only half of a sentence is understood, nothing is done.

## Answer an email

Say “Tell them Friday works”. The reply is written in your tone and put in the box under the email. Say “Make it shorter” or “Add that parking is free” to change it.

Say “Send it”, and the app asks who it goes to. Only after your yes does it leave, and the time to undo it starts as usual.

## Talk instead of typing

Every box for an email has a microphone. In any other text box hold **Ctrl**, **Shift** and **Space**. Your words go where the cursor is, without the ums, and with your corrections followed: “Thursday, no wait, Friday” becomes Friday.

## Talk with the assistant, hands-free

Press “Just talk to me” under [Chat](/assistant), or “Talk hands-free” beside the box of the assistant on any screen. Then put the phone down and talk. It notices when you have finished, answers aloud, and listens again.

- **Interrupt it:** just start talking. It stops at once. If that was only a noise, it goes on where it was. When your browser does the listening, press the round button instead.
- **Say yes to a suggestion:** changes to mail, a task and a draft can be accepted by saying yes. You hear what came of it. Everything else still needs a press on its button, and a draft is never sent this way.
- **Have a moment to yourself:** “Mute” switches the microphone off while the conversation stays open.
- **End it:** say goodbye, say that’s all, or press “End”. It also ends when you leave the page, press **Escape**, or say nothing for a minute and a half.

## Have your inbox read to you

Press “Read to me” under [Focus](/mail/focus), or say “Read my inbox”. Each email is told in a sentence or two. Then say archive, later, skip, what to answer, or “read it all”. Say “undo everything” to take back the whole round.

## What voice never does

- Empty the trash, or switch rules. Blocking a sender still asks for a press.
- Send after one sentence.
- Listen while you are not pressing anything, except in the pauses when your inbox is read to you, and in a hands-free conversation from when you start it until it ends. The screen shows that it is listening for as long as it does.

## Who listens

Choose under [Voice](/mail/settings/voice): the connected AI, your browser, or this computer only. Recordings are not kept. The answers in a hands-free conversation are said by the connected AI’s voice, or by your computer’s own when that cannot be reached. Add names that are often misheard on the same page.
`,
  },
  {
    slug: "keyboard-shortcuts", title: "Keyboard shortcuts", topic: "mail",
    summary: "Move, open, archive and answer without the mouse. Press ? on the mail screen for the full list.",
    words: "keys hotkeys keyboard fast j k command palette",
    screens: [{ href: "/mail", label: "Mail" }],
    body: `
## On the mail screen

- **j** and **k**: next and previous email, also while one is open
- **Tab** and **Shift+Tab**: next and previous inbox tab
- **Enter** or **o**: open it
- **Escape**: back to the list, or clear the selection
- **/**: search
- **e**: archive
- **#**: delete, or put back from the trash
- **h**: snooze
- **z**: undo the last change
- **s**: star
- **l**: labels
- **u** and **Shift+I**: mark unread, mark read
- **Shift+U**: stop mail from this sender
- **x**: select, with **Shift+J** and **Shift+K** for the ones next to it
- **Shift+V**: open emails over the list or beside it
- **.**: every action for this email
- **r**, **a**, **f**: reply, reply all, forward
- **c**: new email
- **v**: hold it and talk, see [Voice](/help/voice)
- **?**: this list

You can choose other keys, or turn them off, under [Shortcuts](/mail/settings/shortcuts). That changes them for you only.

They act on the selected conversations, or else on the open or highlighted one. They are off while you type in a text box.

## Everywhere

Press **Ctrl+K**, or **⌘K** on a Mac, to jump to any screen by name, and **Ctrl+J** to open the assistant. **g** then **i** goes to the inbox, **g** then **a** to the assistant. **Ctrl+B**, or **⌘B**, makes the sidebar narrow or wide.

## Writing

**Ctrl+Enter** sends, with the usual time to undo. **Ctrl+Shift+Enter** also archives the conversation, and **Ctrl+Shift+L** lets you choose a time.
`,
    related: ["read-and-sort-mail", "write-and-send"],
  },
];
