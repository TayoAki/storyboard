import type { Article } from "./types";

export const MAIL: Article[] = [
  {
    slug: "read-and-sort-mail", title: "Read and sort your mail", topic: "mail",
    summary: "The mail screen has your inbox, search and labels, and shows what your rules did with each conversation.",
    words: "inbox search archive star unread thread conversation open images html",
    screens: [{ href: "/mail", label: "Mail" }],
    body: `
Choose a view on the left: Inbox, Starred, Drafts, Sent, Archived, All mail, or a label. Type in the search box and press Enter.

Select one or more conversations to archive, star, label or mark them. Marks on a row tell you when a rule acted on it, wants to act, or will act later.

## Undo something you did by hand

Open “Recent changes”. Each change has an Undo. Opening a conversation marks it as read. That is not listed, but “Mark unread” reverses it.

## Why email looks plain

Emails are shown as text. Their design is left out, and pictures from outside are not loaded, so a sender cannot tell that you opened it.

Look out for two warnings. One says that the sender could not be verified. The other says that a link does not go where it seems to.

## Limits

This screen has only been tried on the practice mailbox so far. It shows one mailbox at a time.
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

## Send later

Open the menu beside Send. An email can wait up to 24 hours. Until then you can move or cancel it in the [Outbox](/mail/compose/outbox).

## “Needs your answer”

If sending was interrupted, the app does not know whether the email left. It does not try again by itself, because that could send it twice. Look in your Sent folder, then tell the app what you found.

## Limits

- Text only: no bold, links or pictures in the message.
- No Bcc yet.
- Up to 10 files, 15 MB together. Programs and scripts are refused.
- A forward does not take the original’s files along.
- Sending through a connected Gmail account has not been tried live yet. Check your Sent folder after the first one.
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

## If you use labels in Gmail

They are meant to be the same labels in both places, so a change here should show up there. This has not been tried on a live mailbox yet.
`,
    related: ["actions", "status-labels", "sender-categories"],
  },
  {
    slug: "keyboard-shortcuts", title: "Keyboard shortcuts", topic: "mail",
    summary: "Move, open, archive and answer without the mouse. Press ? on the mail screen for the full list.",
    words: "keys hotkeys keyboard fast j k command palette",
    screens: [{ href: "/mail", label: "Mail" }],
    body: `
## On the mail screen

- **j** and **k**: next and previous conversation
- **Enter** or **o**: open it
- **Escape**: back to the list, or clear the selection
- **/**: search
- **e**: archive
- **s**: star
- **l**: labels
- **x**: select
- **Shift+I** and **Shift+U**: mark read, mark unread
- **r**, **a**, **f**: reply, reply all, forward
- **c**: new message
- **?**: this list

They act on the selected conversations, or else on the open or highlighted one. They are off while you type in a text box.

## Everywhere

Press **Ctrl+K**, or **⌘K** on a Mac, to jump to any screen by name.

## Writing

**Ctrl+Enter** sends, with the usual time to undo.
`,
    related: ["read-and-sort-mail", "write-and-send"],
  },
];
