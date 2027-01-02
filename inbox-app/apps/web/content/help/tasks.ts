import type { Article } from "./types";

export const TASKS: readonly Article[] = [
  {
    slug: "attachments", title: "Save attachments in Google Drive or OneDrive", topic: "mail",
    summary: "The files people send you go to the right folder of your own drive, by themselves or when you press a button.",
    words: "attachment file google drive onedrive folder save upload filing auto invoice document sharepoint",
    screens: [{ href: "/attachments", label: "Attachments" }],
    body: `
## Set it up

1. Open [Attachments](/attachments) and connect Google Drive or OneDrive. You sign in on a page of theirs.
2. Press “Add a folder”. Open one of your own folders, or write a new one such as Finance/Invoices.
3. Say under “In your words” what belongs where, and what to leave alone.
4. Press “Try it on recent email”. You see where your latest attachments would go. Nothing is saved until you say so.
5. Switch on “Save the attachments of new email”.

The owner or an admin of the mailbox can do this.

## What happens then

When the AI is sure, the file goes to its folder. When it is not, it asks you under “Where do these belong?”. With “Ask me every time” it always asks. Logos, calendar invitations, programs and files above 25 MB are left out.

Your answers teach it. So does moving a file: open the menu beside it under “Lately”. “Take it out of the drive” puts it in the trash of your drive, where you can get it back.

## Save one yourself

Under the files of an email, press “Save to drive” and choose the folder.

## Good to know

- Files only go to folders on your list, and are never shared with anybody. Who can open a folder is up to you, in your drive.
- Your email stays as it is.
- Your drive is connected through Composio, which passes the file on.
- If the drive gives no clear answer, the file is not sent a second time by itself. Look in your drive, then save it again.
- The AI sees the name of the file and the beginning of the email, never what is in the file.
`,
    related: ["projects", "connect-apps", "what-the-ai-sees"],
  },
  {
    slug: "projects", title: "Keep everything about a project together", topic: "mail",
    summary: "Conversations, files and tasks of one piece of work on one page. The AI can file new email into it.",
    words: "project folder organise organize file filing automatic sort archive pin client deal document name naming rename attachment",
    screens: [{ href: "/projects", label: "Projects" }, { href: "/projects/setup", label: "Suggest projects" }],
    body: `
A project is one piece of work, one client, one deal or one event. Filing only changes where you find things in this app. Nothing in your mailbox is moved, labelled or archived.

## Start with a list

1. On [Projects](/projects), press “Suggest projects”, then “Find my projects”. The owner or an admin can do this.
2. Rename, merge or leave out what the AI found. Nothing is made yet.
3. Press the button at the bottom to make them. That is the only step that changes anything.

You can also press “New project” and add a line about what belongs in it. The AI goes by that line.

## New email

With “File new email by itself” on, the AI puts each new conversation in the project it is about. Later emails in that conversation follow without asking the AI again. When it is not sure, it asks you under “Where do these belong?”.

To put a conversation somewhere else, use the button beside its subject, or the menu on the project. Your choice stands, and the AI learns from it. “Undo” takes a change back.

## Files

Files that came with the conversations are sorted by kind and get one clear name, such as 2027-01 Harbour Street invoice.pdf. Choose the pattern under “Names of files”, or rename a single file. The emails keep the sender’s names.

## Keep the list short

- Drag projects into the order you want. The menu on each has “Move up” and “Move down”.
- Pin up to five. They show in the mail sidebar.
- Archive a project when it is finished. Everything stays in it, and new email no longer goes there.

## What the AI reads

For a list: who wrote, the subject and the preview of your 200 most recent conversations, without mail that has an unsubscribe link. For filing: the sender, the subject and the first 600 characters of the newest email. Never the files or their names. It counts toward your [daily AI limit](/help/insights-and-usage).
`,
    related: ["attachments", "tasks", "sender-categories", "what-the-ai-sees"],
  },
  {
    slug: "tasks", title: "Turn an email into a task", topic: "mail",
    summary: "By hand from the email, by a rule, or from a suggestion you accept. The task keeps a link to the email.",
    words: "to do todo list project assign board week plan template done",
    screens: [{ href: "/tasks", label: "Tasks" }, { href: "/tasks/board", label: "Board" }, { href: "/tasks/week", label: "Week plan" }],
    body: `
## Three ways to make one

- **By hand.** Open the email and press “Make a task”. Or press “New task” on the [Tasks](/tasks) screen.
- **By a rule.** Add the action “Make a task”. The task is named after the subject. Choose a [template](/tasks/templates) to give it steps, a due date, a project or a person. One email makes one task, even when several rules match.
- **From a suggestion.** See [Let the AI suggest tasks](/help/task-suggestions).

Making or finishing a task never changes the email.

## When it is done

Press “Finish”. If the task came from an email, two buttons appear: “Archive the conversation” and “Write a reply”. Neither happens unless you press it.

## Working with others

In a shared mailbox everyone sees the same tasks. Anyone who may work in it can take one or give it to someone. When a person leaves the mailbox, their open tasks stay and stand under Nobody on the [People](/tasks/people) screen.

## Undoing what a rule made

Undo on the activity screen removes the task, unless someone has changed it since. Then it stays, and its history says so.
`,
    related: ["task-reminders", "task-suggestions", "actions"],
  },
  {
    slug: "task-reminders", title: "Reminders and repeating tasks", topic: "mail",
    summary: "Pick a reminder on the task, choose once where reminders go, and let regular work come back by itself.",
    words: "remind due date repeat recurring weekly monthly every slack telegram skip alarm",
    screens: [{ href: "/tasks/settings", label: "Task settings" }, { href: "/tasks/repeating", label: "Repeating" }],
    body: `
## Get a reminder

1. In [Task settings](/tasks/settings), choose a channel under “Send reminders to”. [Connect one first](/help/notifications).
2. On the task, choose a “Reminder”: on the day, at the due time, an hour before, the day before, or a time of your own.

Without a channel, the reminder only shows on the Today screen. Quiet hours hold it back until they end. If the app was down at that time, the reminder comes when it is back. A time that had already passed when you set it is not sent.

There is one channel for the whole mailbox, not one for each person.

## Tasks that come back

Give the task a due date and choose how often it “Repeats”. One is open at a time. When you finish it, the next one is made. If you were late, the next is the first date from today on.

- “Skip this one” leaves out one date.
- A new due date moves only that one.
- Deleting the open one ends the repeat.

Dates follow the time zone of the mailbox. A reminder for 9:00 comes at 9:00 also after the clocks change.
`,
    related: ["tasks", "notifications", "reminders"],
  },
  {
    slug: "task-suggestions", title: "Let the AI suggest tasks", topic: "mail",
    summary: "The AI looks for things people ask you to do and shows their own words. Nothing becomes a task until you say so.",
    words: "ai suggest action items extract automatic find request",
    screens: [{ href: "/tasks/suggestions", label: "Suggestions" }, { href: "/tasks/settings", label: "Task settings" }],
    body: `
Suggestions are off at first. The owner or an admin switches them on in [Task settings](/tasks/settings).

## What you see

Each suggestion shows the sentence it rests on. The app checks that those words are in the email, and throws the suggestion away if they are not. You can “Make it a task”, “Change it first”, or say “Not a task”.

A suggestion never sets a person or a project. You do that.

## What is read

New emails from people, once each. Newsletters, automatic mail and calendar mail are left out. It counts toward your [daily AI limit](/help/insights-and-usage).

## How good is it?

It makes mistakes. In our test of 46 invented emails it found 21 of 23 requests. Of its 24 suggestions, 3 were for things nobody had asked. Sales mail is the usual cause. An email written to trick it can get a suggestion onto the list, so read the quoted words before you accept.
`,
    related: ["tasks", "what-the-ai-sees", "insights-and-usage"],
  },
];
