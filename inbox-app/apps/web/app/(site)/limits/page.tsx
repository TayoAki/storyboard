import { notetakerReady } from "@app/core";
import Link from "next/link";
import { Band, Hero, Ledger } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "What it cannot do", description: "What is untested, what is missing, and what the app will not do on purpose.", path: "/limits" });

export default function LimitsPage() {
  return (
    <>
      <Hero title="What it cannot do" lead="Read this before you decide. It lists what is untested, what is missing, and what is left out on purpose." />
      <Band title="Written, but not proven" intro="Tested against stand-ins, never against the real service.">
        <Ledger
          rows={[
            { term: "A real Gmail or Outlook account", detail: "The connection goes through Composio. Until it has run on a live mailbox, expect surprises, and start with rules that ask first." },
            { term: "Signing in with Google", detail: "Not yet tried against Google itself. Google also has to approve the app before it can be offered widely." },
            { term: "Slack and Telegram", detail: "Messages are built and tested, but not yet sent to the real services." },
            { term: "Google Drive, OneDrive and Teams", detail: "Saving attachments and the assistant in Teams go through Composio. Tested against stand-ins, never against the real services. In Teams, the first answer can take up to five minutes where Microsoft does not tell the app at once." },
            { term: "Connected tools and webhooks", detail: "Tried with test servers of our own, not yet with a real service. Tool servers that ask you to sign in cannot be added by address. Apps are connected through Composio, where you sign in or paste a key. Some services only let in apps that are registered with them, and say so." },
            { term: "Google and Outlook calendars", detail: "The app can read your busy times from them, once the operator has set that up. Tested against stand-ins, never against the real services." },
            { term: "Other browsers", detail: "The screens have been checked in Chromium only." },
          ]}
        />
      </Band>
      <Band title="Not there yet">
        <Ledger
          rows={[
            { term: "Other mail services", detail: "Gmail and Outlook only. No Yahoo, iCloud or a mail server of your own." },
            { term: "Calendar invitations", detail: "There is a calendar and a booking page, but the app does not send invitations, answer them or remind you. It reads outside calendars about every 15 minutes and never changes them." },
            { term: "Recorded calls", detail: notetakerReady(process.env) ? "The notetaker goes to Google Meet, Zoom, Teams and Webex. Somebody in the call has to let it in, and a host can refuse it. It reminds nobody else of an action item." : "You press Record, and the app listens from your own computer. It does not join a call by itself, and it does not record while you are not there. It reminds nobody else of an action item." },
            { term: "Phone apps", detail: "You add the app to your phone from its browser. It then opens like any other app and sends notifications. It is not in the App Store or on Google Play." },
            { term: "Languages", detail: "The screens are in English only. Emails in Spanish, German and French are handled and tested. Other languages are not tested." },
            { term: "A way back in without codes", detail: "If you turn on two-step sign-in and lose both your phone and your recovery codes, the app cannot let you back in." },
            { term: "Emails about new sign-ins", detail: "A sign-in from a new device is pointed out inside the app only." },
            { term: "Formatted email", detail: "Emails you write can have bold, italic, links and lists, but no pictures inside the text. Emails you receive can be shown with their design, but without scripts, forms and working links inside, and pictures sent along inside the email itself are not shown." },
            { term: "All mailboxes at once", detail: "One list shows all your inboxes, but you archive, answer and search in one mailbox at a time." },
            { term: "Old email", detail: "Rules act on new email. The test lab can apply them to your latest 200, and a cleanup sees your latest 10,000 conversations." },
          ]}
        />
      </Band>
      <Band title="Left out on purpose">
        <Ledger
          rows={[
            { term: "Deleting", detail: "No rule or cleanup can delete an email you received. Only you can, and it goes to the trash, where you can get it back. The app never empties the trash. Drafts are different: one you discard, or an old one the app wrote itself, is gone." },
            { term: "Sending what the AI wrote", detail: "There is no setting for this. A person approves it, always." },
            { term: "Opening pages from your email", detail: "The app unsubscribes you with the one request or address a sender offers for it. If they only have a page, you open it yourself." },
            { term: "Telling you who opened your email", detail: "The app adds no hidden pictures to what you send." },
          ]}
        />
      </Band>
      <Band title="Things that depend on others">
        <div className="site-prose">
          <p>The AI service, Composio and your mail provider can each be slow, down or changed. When the AI cannot be reached, the app tries again a few times, and then lists the email under Failures. Rules with fixed conditions do not need the AI.</p>
          <p>Something here out of date? The <Link href="/changelog">list of changes</Link> says what was added last.</p>
        </div>
      </Band>
    </>
  );
}
