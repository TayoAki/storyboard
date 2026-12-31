import type { Article } from "./types";

export const CALENDAR: Article[] = [
  {
    slug: "calendar", title: "Use the calendar", topic: "calendar",
    summary: "Add events, repeat them, and see your day, week or month. Nobody is invited or reminded by the app.",
    words: "event appointment week month agenda repeat recurring series delete time zone",
    screens: [{ href: "/calendar", label: "Calendar" }, { href: "/calendar/settings", label: "Calendar settings" }],
    body: `
Open [Calendar](/calendar). Switch between Day, Week, Month and Agenda. Agenda is a plain list.

## Add an event

1. Press “New event”.
2. Enter a title and the time.
3. Add people if you like. This is only for you: the app does not send invitations.
4. Untick “I am busy during this event” if the time may still be booked.

## Events that repeat

Choose how it repeats under “Repeats”. Open one date to change or delete it. When you delete, you choose “Only this date”, “This date and all after it” or “The whole series”.

## Times

Times are shown in the time zone chosen in [Calendar settings](/calendar/settings). You also choose there which day weeks start on.

## Not there

The app does not remind you of events, by email or otherwise.
`,
    related: ["outside-calendars", "booking-page", "meetings"],
  },
  {
    slug: "outside-calendars", title: "Bring in another calendar", topic: "calendar",
    summary: "Import a calendar file once, or connect Google or Microsoft so busy times are read regularly.",
    words: "import ics export google outlook microsoft sync connect calendar file download",
    screens: [{ href: "/calendar/import", label: "Import" }, { href: "/calendar/connections", label: "Connections" }],
    body: `
## Import a file

1. Save a calendar file (.ics) from your other calendar.
2. Open [Import](/calendar/import) and choose the file.
3. Check what is in it, then add it.

An import can be undone: press “Take it back” next to it.

## Connect Google or Microsoft

Open [Connections](/calendar/connections). This works only if whoever runs the installation has set it up. It has not yet been tried against the real services.

- The app only reads. It never changes the other calendar.
- It looks about every 15 minutes, so something added just now may not count as busy yet.
- Events from there can be seen here, but not edited.
`,
    related: ["calendar", "booking-page"],
  },
  {
    slug: "booking-page", title: "Let people book a time", topic: "calendar",
    summary: "Publish a page with your free times, or put a few of them in an email.",
    words: "booking link schedule appointment guest free slots availability working hours find a time",
    screens: [{ href: "/calendar/booking", label: "Booking types" }, { href: "/calendar/hours", label: "Working hours" }, { href: "/calendar/find-time", label: "Find a time" }],
    body: `
## Publish a page

1. Set your [working hours](/calendar/hours). Add days off there too.
2. Make a [booking type](/calendar/booking), such as a call of 30 minutes.
3. Open [Public page](/calendar/booking/page) and tick “People can book on this page”.
4. Copy the address and give it to people.

Guests see free times and nothing else from your calendar.

## Offer times in an email

Open [Find a time](/calendar/find-time), pick some free times, and press “Save as a draft”. You read it and send it yourself. The times are not held for anyone.

## Why is a time missing?

- An event that makes you busy is in the way.
- It is outside your working hours or on a day off.
- The calendar it is in has “Its events make me busy” ticked. Untick it if that is wrong.
`,
    related: ["calendar", "outside-calendars", "meetings"],
  },
  {
    slug: "meetings", title: "Keep track of your meetings", topic: "calendar",
    summary: "Events with other people get a page for notes, an agenda, decisions and action items.",
    words: "meeting call people series repeating weekly review action items decisions deleted event notes gone",
    screens: [{ href: "/meetings", label: "Meetings" }, { href: "/meetings/review", label: "Weekly review" }],
    body: `
[Meetings](/meetings) lists the events in your calendar that have someone else in them. For a talk that is not in the calendar, press “Add a meeting”.

## If the event changes

- **Moved to another time.** What you wrote comes along.
- **Deleted, or its date taken out of a series.** Your notes stay. The meeting is marked “Not in your calendar any more”, and you find it under [Past meetings](/meetings/past?only=gone).
- **It is really another meeting now.** Press “Move what is written” and choose the right one.

## Look back

- [Weekly review](/meetings/review) shows what took place, what has nothing written down, what was decided and what is late.
- [People](/meetings/people) shows every meeting with one person.
- [Repeating](/meetings/series) puts all dates of a regular meeting on one page.

## What it does not do

It does not record, listen or write minutes for you. It does not look people up outside your own mail and calendar.
`,
    related: ["prepare-a-meeting", "meeting-notes", "calendar"],
  },
  {
    slug: "prepare-a-meeting", title: "Prepare for a meeting", topic: "calendar",
    summary: "See the questions, promises and facts from your conversations with the people you will meet, each with its source.",
    words: "brief briefing preparation before meeting summary quote source what did they say",
    screens: [{ href: "/meetings", label: "Meetings" }, { href: "/meetings/settings", label: "Meeting settings" }],
    body: `
1. Open the meeting and press “Prepare”.
2. Press “Prepare this meeting”. It usually takes less than a minute.
3. Read the lines. Each one quotes an email and links to it.

## What it reads

Only emails between you and the people in the meeting, and only when you press the button. Up to 24 emails, the newest first. Their text goes to the AI service. In [Meeting settings](/meetings/settings) you choose how far back it goes, and name people whose mail is never read.

Mail in your other mailboxes and your team’s own comments are never read for this.

## How far to trust it

The app checks that each quoted sentence is really in the email, and drops the line if it is not. It can still miss something, or put a line under the wrong heading. An email can also say things that are not true. Open the email before you rely on it.

If there is no email with these people, the page says so and shows nothing else.

## Who sees it

People who can use this mailbox in the app. It is never put into a follow-up.
`,
    related: ["meetings", "meeting-notes", "what-the-ai-sees"],
  },
  {
    slug: "meeting-notes", title: "Take notes and send a follow-up", topic: "calendar",
    summary: "Write notes, decisions and action items during a meeting, then turn them into an email draft.",
    words: "minutes note agenda template decision action item owner due date follow-up draft version restore",
    screens: [{ href: "/meetings/notes", label: "Notes" }, { href: "/meetings/actions", label: "Action items" }, { href: "/meetings/templates", label: "Agenda templates" }],
    body: `
## Before

Press “Write an agenda” on the page of the meeting. One point per line, with minutes in brackets if you like. Points you use often can be saved as [templates](/meetings/templates).

## During

- **Notes.** Free text. What you type is remembered in this browser tab until you save it.
- **Decisions.** If one no longer stands, press “Take back”. It stays, struck through.
- **Action items.** What, who and by when. The people you name are not told and not reminded.

## Nothing gets lost

Each time you save a note, the text before it is kept. Open the note to use an old text again. A note you take away stays under [Notes taken away](/meetings/notes?show=away) until you bring it back.

If two people change the same note at once, the second is told and nothing is overwritten.

## After

1. Press “Write a follow-up”.
2. Choose who gets it. Nobody is chosen for you.
3. Tick what goes in. Notes are left out until you tick them, as they may be meant only for you.
4. Press “Save as a draft”, then open the draft, read it and send it yourself.

The follow-up is put together from what you wrote. The AI does not write it.
`,
    related: ["meetings", "prepare-a-meeting", "write-and-send"],
  },
];
