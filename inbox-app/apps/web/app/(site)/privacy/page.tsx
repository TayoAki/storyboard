import { notetakerReady } from "@app/core";
import { billingSetup } from "@app/db";
import Link from "next/link";
import { Blank, LegalDraft } from "@/components/site/LegalDraft";
import { contactEmail, pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Privacy (draft)", description: "A draft privacy notice, not yet reviewed by a lawyer.", path: "/privacy", index: false });

export default function PrivacyPage() {
  const email = contactEmail();
  return (
    <LegalDraft title="Privacy" lead="What the app keeps about you, what it sends to others, and how to take it back. The facts below describe what the software does today.">
      <h2>Who is responsible</h2>
      <p>
        <Blank>Name and legal form of the operator</Blank>, <Blank>postal address</Blank>. Contact: {email ? <a href={`mailto:${email}`}>{email}</a> : <Blank>contact address</Blank>}. <Blank>Data protection officer or representative, if one is needed</Blank>
      </p>

      <h2>When you only read this site</h2>
      <p>No cookie is set and nothing is loaded from other companies. If you choose a light or dark theme, your browser remembers it on your device. If you press a button under “Was this helpful?”, the app adds one to a daily count for that article. It does not record who you are.</p>
      <p><Blank>What the web server and hosting provider log, such as network addresses, and for how long</Blank></p>

      <h2>When you use the app</h2>
      <h3>What is kept</h3>
      <ul>
        <li>Your name and address from Google, and a session for each browser you sign in with.</li>
        <li>For each email the app handles: the sender, the subject, an identifier, the time, which rule matched, why, and what was done.</li>
        <li>Text the app wrote, sent or drafted for you, and text you typed into it: rules, facts, saved replies, chats with the assistant.</li>
        <li>For reply tracking: who a conversation is with, its subject, and one line on why an answer is due.</li>
        <li>Addresses of people who were sent a first reply to an enquiry, so nobody gets it twice.</li>
        <li>Your address book: names, addresses and companies of people you write with, when you wrote and the subject, and the notes, tags, leads and lists you add. Also which follow-up emails they were sent.</li>
        <li>Files you add to the app.</li>
        <li>Your tasks: what you write in them, and for a task about an email its sender, its subject and, if the AI suggested it, the sentence it rests on. The same for suggestions.</li>
        <li>What was sent to a tool you connected, and its answer.</li>
        <li>Your calendar: events you add or import, and copies of events from outside calendars you connect.</li>
        <li>Your meetings: notes with their earlier versions, agendas, decisions and action items, and who they are about. For a meeting you prepared, also the sentences quoted from your emails. For a meeting you recorded: what was said, in writing, and a summary. The sound is not stored.</li>
        <li>For each booking: the guest’s name, address, time zone, note and time, and which emails about it were sent.</li>
        <li>A log of account events, such as a mailbox being added or removed, and of your sign-ins with the kind of browser. The log stays after a mailbox is gone, for 12 months.</li>
        <li>If you turn on two-step sign-in: its key, encrypted, and a fingerprint of each recovery code.</li>
        <li>For a cleanup preview: the sender, subject and a short extract of each conversation found.</li>
      </ul>
      <h3>What is not kept</h3>
      <p>The full text of emails you receive stays in your mailbox. The app reads it when it needs to, and keeps only the short extracts named above. The exception is the practice mailbox, which lives inside the app.</p>
      <h3>How long</h3>
      <ul>
        <li>Cleanup previews: 7 days, or 60 days if you used them. Old ones are removed when you next start a preview.</li>
        <li>Changes noticed in your own mail program, if you turned learning on: 90 days.</li>
        <li>The text of old drafts the app deleted at your request: 30 days.</li>
        <li>The log of requests made with an API key: 30 days.</li>
        <li>Counts that limit how often someone can use a booking page: about 2 days, until the page is next used. The network address is kept only as a fingerprint.</li>
        <li>A sign-in: 30 days after you last used it, 90 days at most.</li>
        <li>Account events and sign-ins: 12 months.</li>
        <li>A closed account: 14 days, then it is deleted.</li>
        <li>Everything else: until you delete it, or for the time you <Link href="/help/retention-and-ai-record">choose for each kind of record</Link>. <Blank>Decide whether this needs a limit</Blank></li>
      </ul>

      <h2>Who else receives data</h2>
      <ul>
        <li><strong>The AI service.</strong> For emails that need the AI: the sender, the subject and the beginning of the text, up to 4,000 characters. For drafts also your writing profile and the facts that fit. When you prepare a meeting: the beginning of up to 24 emails with the people in it. When you talk to the app: your voice, to turn it into words, unless you chose your browser or your own computer for that, and the answers that are said aloud. When you record a meeting: its sound in short pieces, unless you chose to have it written down on your own computer, and then the text, for the notes. <Link href="/help/what-the-ai-sees">The full list</Link>. This installation uses <Blank>name of the AI service, its country, and whether it may keep or train on the data</Blank>.</li>
        {billingSetup().on && <li><strong>Stripe.</strong> If you buy a plan, you give Stripe your payment details on its own page. This app tells Stripe your email address, and keeps only which plan you pay for and until when. <Blank>Contract, country and safeguards</Blank></li>}
        <li><strong>Composio.</strong> If you connect Gmail or Outlook, your email passes through it and it holds the access. <Blank>Contract, country and safeguards</Blank></li>
        {notetakerReady(process.env) && <li><strong>Recall.ai.</strong> If you let the notetaker join your calls: the link of the call, your first name, and the sound and picture of the call, from which it writes down the words. Everything is deleted there once we have the words, at the latest after a day. <Blank>Contract, country and safeguards</Blank></li>}
        <li><strong>Your browser’s maker.</strong> If you turn on notifications on a phone or computer: Google, Apple, Mozilla or Microsoft carries them to the device. They are encrypted for that device and cannot be read on the way.</li>
        <li><strong>Google.</strong> For signing in and as your mail provider.</li>
        <li><strong>Google or Microsoft calendar.</strong> Only if you connect one. The app reads events and sends nothing about you.</li>
        <li><strong>Your guests.</strong> Your booking page shows the name you chose and your free times.</li>
        <li><strong>Slack or Telegram.</strong> Only if you connect them: the sender, the subject and the reason for a notification, or the title of a task you want to be reminded of. If you ask the assistant there, also your questions and its answers, which can quote your email. Telegram keeps a voice message you send to your bot; we listen to it once and keep only the words.</li>
        <li><strong>Google Drive or OneDrive.</strong> Only if you connect one: the attachments you save there, or let the app save there, pass through Composio on the way.</li>
        <li><strong>Microsoft Teams.</strong> Only if you switch the assistant on there: your questions and its answers, which can quote your email, pass through Composio. To find what is meant for it, the app reads the chat you have with yourself. Notes that are not for it are not kept.</li>
        <li><strong>Services you connect as tools.</strong> Only if you connect them: the values you approve, one call at a time. They can include a sender, a subject or words the AI wrote from an email. Webhooks you make send ids, states and names of rules, and nothing from an email.</li>
        <li><strong>AI tools you give a key.</strong> They can read senders, subjects and what your rules did.</li>
        <li><strong>Hosting.</strong> <Blank>Provider and country</Blank></li>
      </ul>

      <h2>Cookies</h2>
      <ul>
        <li>A sign-in cookie, set when you sign in.</li>
        <li>A short-lived cookie while you sign in with Google. It protects that step.</li>
        <li>The same while you connect an outside calendar.</li>
        <li>With two-step sign-in, a cookie of ten minutes between the two steps.</li>
        <li>A cookie that recognises this browser, so that a sign-in from a new one can be pointed out.</li>
        <li>A cookie that remembers how you folded the app’s menu, set when you change it.</li>
      </ul>
      <p>There are no cookies for advertising or for measuring visits.</p>

      <h2>People who write to you</h2>
      <p>Their emails are handled too. If you use the app for your business, you may have duties towards them. <Blank>Explain the roles of operator and customer, and add a data processing agreement if one is needed</Blank></p>

      <h2>Your choices</h2>
      <ul>
        <li><Link href="/help/export-and-delete">Download your data</Link> as a file.</li>
        <li>Delete the data of a mailbox, or remove the mailbox altogether.</li>
        <li><Link href="/help/close-your-account">Close your account</Link>. It is deleted after 14 days unless you sign in again.</li>
        <li><Link href="/help/retention-and-ai-record">See which emails an AI model has read</Link>.</li>
        <li><Blank>Rights under the law that applies, such as access, correction, objection and complaint to an authority</Blank></li>
      </ul>

      <h2>Legal basis</h2>
      <p><Blank>The basis for each purpose, under the law that applies</Blank></p>

      <h2>Changes</h2>
      <p>Version: draft of 31 December 2026. <Blank>How changes are announced</Blank></p>
    </LegalDraft>
  );
}
