/** What was added, newest first, from the project's own history. Dates are the day the work was merged. */
export type Release = { id: string; date: string; title: string; summary: string; added: { text: string; href?: string }[] };

export const RELEASES: Release[] = [
  {
    id: "drive-and-teams", date: "2027-01-02", title: "Your files in your drive, the assistant in Teams",
    summary: "Attachments go where you keep things, and you can ask about your mail in Microsoft Teams.",
    added: [
      { text: "Attachments saved in the right folder of Google Drive or OneDrive, by rules in your own words. When it is not sure, it asks", href: "/help/attachments" },
      { text: "A button under every email to save its files in your drive", href: "/help/attachments" },
      { text: "The assistant in Microsoft Teams, in the chat with yourself. You answer yes or no before anything changes", href: "/help/assistant-in-teams" },
    ],
  },
  {
    id: "everyday", date: "2027-01-02", title: "Less to do for everyday email",
    summary: "Four small things you do many times a day now take one press.",
    added: [
      { text: "Newsletters and notifications stand in one row of the inbox: open it, or archive them all at once", href: "/help/read-and-sort-mail" },
      { text: "Delete an email, with an undo and a trash to get it back from", href: "/help/read-and-sort-mail" },
      { text: "Pictures, PDFs and text files open in a preview, one after another", href: "/help/read-and-sort-mail" },
      { text: "Sign-in codes can be copied from the list, without opening the email", href: "/help/read-and-sort-mail" },
    ],
  },
  {
    id: "notetaker", date: "2027-01-02", title: "A notetaker in your calls, and the app on your phone",
    summary: "It goes to the call for you, and your inbox goes with you.",
    added: [
      { text: "Talk with the assistant hands-free: it listens, answers aloud and listens again, and you can interrupt it", href: "/help/voice" },
      { text: "A notetaker that joins Google Meet, Zoom, Teams and Webex by itself and writes the notes", href: "/help/record-a-meeting" },
      { text: "A switch beside each coming call, and what became of it: waiting to be let in, taking notes, notes ready", href: "/meetings" },
      { text: "The app on your phone’s home screen, in a window of its own", href: "/help/on-your-phone" },
      { text: "Notifications on your phone or computer, without Slack or Telegram", href: "/phone" },
      { text: "The assistant in Telegram: write to your bot or send it a voice message, with the same buttons as in the app", href: "/help/assistant-in-telegram" },
    ],
  },
  {
    id: "outlook", date: "2027-01-01", title: "Outlook, beside Gmail",
    summary: "Connect an Outlook.com or Microsoft 365 mailbox, and everything works on it.",
    added: [
      { text: "Rules, drafts, the assistant and search on Outlook mail. Labels are your Outlook categories", href: "/help/connect-gmail" },
      { text: "Gmail and Outlook side by side: switch between them from the sidebar", href: "/accounts" },
    ],
  },
  {
    id: "companies", date: "2027-01-01", title: "For whole companies, and in Slack",
    summary: "Bring your colleagues, pay for everybody in one place, and ask the assistant where you already talk.",
    added: [
      { text: "A company with its people and mailboxes, where running it opens nobody’s mail", href: "/help/your-company" },
      { text: "One plan for all of them, with a bill that follows when somebody joins or leaves", href: "/help/plans-and-billing" },
      { text: "The assistant in Slack, with the same buttons as in the app", href: "/help/assistant-in-slack" },
      { text: "Figures for the whole company, mailbox by mailbox" },
    ],
  },
  {
    id: "recorder", date: "2027-01-01", title: "Meetings that write their own notes",
    summary: "Record a call or a talk in the room, and read what was decided.",
    added: [
      { text: "A recorder in the app for online calls, for a room, and for recordings you already have", href: "/help/record-a-meeting" },
      { text: "A reminder when a call starts, and a bar that stays with you while you go on working", href: "/meetings" },
      { text: "Summary, decisions, action items and open questions, each linked to the moment it was said" },
      { text: "A follow-up email drafted for the others, and the notes emailed to you if you want", href: "/meetings/settings" },
      { text: "A search through everything that was said in any meeting", href: "/meetings/recorded" },
    ],
  },
  {
    id: "voice", date: "2027-01-01", title: "Talk to your inbox",
    summary: "Hold a button, say what should happen, and it happens.",
    added: [
      { text: "Commands by voice: archive, snooze until Monday at nine, label, next, undo, and two in one sentence", href: "/help/voice" },
      { text: "Answers by voice: say “tell them Friday works” and read the finished reply before it goes" },
      { text: "Dictation in every text box, without the ums, and with the names of your people spelled right" },
      { text: "Your inbox read aloud, one email at a time, while you say what to do with each", href: "/mail/focus" },
      { text: "Your choice of who listens: the connected AI, your browser, or only your own computer", href: "/mail/settings/voice" },
    ],
  },
  {
    id: "less-work", date: "2027-01-01", title: "Less work for you",
    summary: "A setup that asks one thing at a time, and three things that took too many steps.",
    added: [
      { text: "A new setup: choose what happens to each kind of email while an inbox beside it shows the result, then have your own mail sorted", href: "/help/guided-setup" },
      { text: "Short animated scenes that show what the app does, in the setup and on the home page" },
      { text: "Unsubscribe in one press: the app asks the sender, and lists only those who need you", href: "/help/unsubscribe-and-stop-senders" },
      { text: "“Wrong choice?” on every email: pick what should have happened, and the rules change with it", href: "/help/activity-and-undo" },
      { text: "A shorter menu, with every other page one search away" },
    ],
  },
  {
    id: "projects", date: "2027-01-01", title: "Projects that fill themselves",
    summary: "Everything about one piece of work in one place.",
    added: [
      { text: "A page for each project with its conversations, files and tasks", href: "/help/projects" },
      { text: "A suggested list of projects from your recent email, approved in one go" },
      { text: "New email filed by the AI, with a question when it is not sure and an undo for all of it" },
      { text: "One clear name for every file, pinned projects in the mail sidebar, and an archive for finished ones" },
    ],
  },
  {
    id: "tasks", date: "2026-12-31", title: "Tasks from your email",
    summary: "Turn an email into something to do, and see it through.",
    added: [
      { text: "Tasks made by hand, by a rule that can be undone, or from a suggestion you accept", href: "/help/tasks" },
      { text: "Today, upcoming, a week plan, a board, projects and tasks by person" },
      { text: "Repeating tasks, and reminders through your own channel", href: "/help/task-reminders" },
      { text: "Task suggestions that quote the email. Off until you switch them on", href: "/help/task-suggestions" },
    ],
  },
  {
    id: "meetings", date: "2026-12-31", title: "Before and after a meeting",
    summary: "Prepare from your own emails, and keep what came out of it.",
    added: [
      { text: "A preparation from your emails with the people you will meet, each line with its source", href: "/help/prepare-a-meeting" },
      { text: "Notes with every earlier version, agendas, decisions and action items", href: "/help/meeting-notes" },
      { text: "A follow-up from what you wrote, saved as a draft" },
      { text: "Help for the calendar and the booking page", href: "/help/calendar" },
    ],
  },
  {
    id: "people", date: "2026-12-31", title: "People, leads and follow-ups",
    summary: "See who you write with, and keep track of enquiries.",
    added: [
      { text: "An address book built from your mail, with companies, tags, fields, duplicates, and import and export" },
      { text: "Enquiries on a board with your own stages, and a report on where they come from" },
      { text: "Follow-up sequences that end at the first answer, as drafts or sent for you", href: "/safety" },
      { text: "A do-not-contact list that no follow-up goes past" },
    ],
  },
  {
    id: "security", date: "2026-12-31", title: "Security and privacy choices",
    summary: "A second step when you sign in, a say in what is kept, and a way to leave.",
    added: [
      { text: "Two-step sign-in with an authenticator app and recovery codes", href: "/help/two-step-sign-in" },
      { text: "Sign-in history, new devices, and a list of what was done in your name", href: "/help/sign-in-history" },
      { text: "Every connection and API key on one screen, with a button to end it", href: "/help/connections-and-keys" },
      { text: "Trusted senders and blocked domains", href: "/help/trusted-and-blocked-senders" },
      { text: "Removing old records by themselves, and a list of the emails an AI model has read", href: "/help/retention-and-ai-record" },
      { text: "Closing your account, with 14 days to change your mind", href: "/help/close-your-account" },
    ],
  },
  {
    id: "calendar", date: "2026-12-31", title: "A calendar and a booking page",
    summary: "See your week, and let people pick a free time.",
    added: [
      { text: "Day, week, month and list views, repeating events, and import and export of calendar files" },
      { text: "A public page where people book, move and cancel, without seeing your calendar", href: "/safety" },
      { text: "Free times put into an email draft" },
      { text: "Reading outside calendars, not yet tried against the real services", href: "/limits" },
    ],
  },
  {
    id: "site", date: "2026-12-31", title: "This site and the help centre",
    summary: "The app can now explain itself before you sign in.",
    added: [
      { text: "Pages about each part of the app, with working examples", href: "/features" },
      { text: "Help articles with search, linked from the screens they are about", href: "/help" },
      { text: "Published test results", href: "/accuracy" },
    ],
  },
  {
    id: "conversations", date: "2026-12-31", title: "Rules that follow a conversation",
    summary: "Rules know what came before, and can name things for you.",
    added: [
      { text: "Choose whether a rule sees every reply, only the first message, or stops once you join in", href: "/help/conversations" },
      { text: "Labels, folders and notes with a part the AI fills in, within your limits", href: "/help/ai-written-parts" },
      { text: "Conditions for attached files and calendar mail", href: "/help/conditions" },
      { text: "Starter rules in English, Spanish, German and French", href: "/help/rule-templates" },
    ],
  },
  {
    id: "depth", date: "2026-12-31", title: "Smarter rules, and a full mail screen",
    summary: "More to do with a rule, and fewer reasons to leave the app.",
    added: [
      { text: "Several rules on one email, waiting before acting, and exceptions", href: "/help/rule-order" },
      { text: "Rule sets with dates and hours, rule history, and deleted rules you can bring back", href: "/help/rule-sets" },
      { text: "Reading, writing and sending email, with ten seconds to undo a send", href: "/features/mail" },
      { text: "Bulk cleanup of old mail with a preview and one undo", href: "/features/cleanup" },
      { text: "Sender categories and a filter for cold email", href: "/features/cold-email" },
      { text: "Writing profile, facts and saved replies for drafts", href: "/features/drafting" },
      { text: "Digests you can shape, and messages to Slack or Telegram", href: "/features/digests" },
      { text: "Learning from corrections you make in your own mail program", href: "/help/learn-from-corrections" },
      { text: "Attachments, and files that go along with drafts", href: "/help/attach-files" },
      { text: "Sign-in with several mailboxes for each person", href: "/help/several-mailboxes" },
      { text: "An API with keys you can limit", href: "/help/api-keys" },
      { text: "A forward now asks first when the sender may be forged. Our own test found that gap." },
    ],
  },
  {
    id: "first", date: "2026-12-31", title: "The first version",
    summary: "Rules that act on email, stop before sending, and can be undone.",
    added: [
      { text: "Rules, the review queue, and undo", href: "/features/rules" },
      { text: "Replies to website enquiries, with strict limits", href: "/features/leads" },
      { text: "The test lab", href: "/features/test-lab" },
      { text: "Rules from a plain sentence, and an assistant to ask", href: "/features/plain-english" },
      { text: "Reply tracking and follow-up drafts", href: "/features/replies" },
      { text: "Senders, insights, usage, settings and guided setup", href: "/help" },
    ],
  },
];
