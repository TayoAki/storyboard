import Link from "next/link";
import { Band, Hero, Ledger } from "@/components/site/parts";
import { contactEmail, pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Security", description: "How the app protects your account and your email, who else is involved, and what has not been checked.", path: "/security" });

export default function SecurityPage() {
  const email = contactEmail();
  return (
    <>
      <Hero title="Security, without the badges" lead="No outside firm has audited this app, and it holds no security certificate. Here is what the code does, so you or someone you trust can judge it." />
      <Band title="Signing in">
        <Ledger
          rows={[
            { term: "No password here", detail: "You sign in with Google. It is asked only for your name and address, not for your mail. A server used for development can also offer a sign-in without a password, which must be off on a public server." },
            { term: "Sessions", detail: <>The database keeps only a fingerprint of each session. A sign-in ends 30 days after you last used it, and after 90 days at the latest. <Link href="/help/sign-in-and-devices">See and end your sessions</Link></> },
            { term: "Two-step sign-in", detail: <>Optional. After Google, the app asks for a code from an authenticator app. Until the code is right there is no session at all, and wrong codes are limited. It needs an encryption key on the server. <Link href="/help/two-step-sign-in">Turn it on</Link></> },
            { term: "Sign-in history", detail: <>Sign-ins and wrong codes are listed for 12 months, and new devices are pointed out in the app, not by email. IP addresses are not stored. <Link href="/help/sign-in-history">Read your history</Link></> },
          ]}
        />
      </Band>
      <Band title="Keeping people apart">
        <Ledger
          rows={[
            { term: "Signed in or not", detail: "Every page and address is closed unless it is on a short public list, such as this site and the booking pages people open. An automated test goes through the whole app and fails if anything else opens." },
            { term: "Your mailbox only", detail: "Each request is checked against the mailboxes you belong to. Someone else’s item looks the same as one that does not exist." },
            { term: "Other websites", detail: "A page on another site cannot make a change here in your name." },
          ]}
        />
      </Band>
      <Band title="Your mail account">
        <Ledger
          rows={[
            { term: "No mail password", detail: "The app never asks for it and never stores it." },
            { term: "Composio in between", detail: "Gmail and Outlook are connected through a separate service called Composio. You approve it on a Google or Microsoft screen. Composio holds the access, and your email passes through it." },
            { term: "Leaving", detail: "Removing a mailbox tells Composio to end the access. You can also end it in your Google account at any time." },
            { term: "Not run live", detail: "This connection is written from Composio’s documentation and tested against stand-ins, not against a live account." },
          ]}
        />
      </Band>
      <Band title="Secrets and emails">
        <Ledger
          rows={[
            { term: "Slack and Telegram", detail: "The addresses and bot tokens you save are encrypted before they are stored, and left out of exports." },
            { term: "API keys", detail: "A key is shown once. Only a fingerprint is kept. Each key does only what you ticked, and never more than the person who made it may do." },
            { term: "Connected apps and tools", detail: "You can let rules and the assistant use other services. Whatever changes something waits until a person has read exactly what would be sent, and to whom. Looking things up runs by itself only in apps where you have switched that on. Apps are reached through Composio, which keeps your sign-in to them. The app calls only public https addresses, and follows no redirects. It cannot tell what the other service does with what you approve." },
            { term: "Attachments in your drive", detail: "Files go only to folders you put on the list. The app never shares one, and takes a file out only when you say so, into the trash of your drive." },
            { term: "Webhooks", detail: "The app can tell your own program that something happened. Such messages are signed and carry ids, states and names of rules, never the text, subject or sender of an email." },
            { term: "Outside calendars", detail: "If you connect one, the app asks only to read. The key it gets is encrypted before it is stored." },
            { term: "Booking links", detail: "The links in a guest’s email hold a long random code. Each does one thing, and only a fingerprint of it is kept." },
            { term: "Email as text", detail: "Emails are shown as text. If you ask for the design, it is cleaned first and shown in a closed-off frame. Scripts never run. Outside pictures load only when you ask, through this app. Links that disguise where they go are pointed out." },
            { term: "The AI service", detail: <>Parts of emails are sent to the AI service this installation uses. <Link href="/help/what-the-ai-sees">Exactly what is sent, and when</Link></> },
            { term: "The database", detail: "Subjects, senders, rules and the texts the app sent or drafted are stored unencrypted by the app. Whoever runs the server should encrypt its disks and backups." },
          ]}
        />
      </Band>
      <Band title="Found a problem?">
        <div className="site-prose">
          {email ? (
            <p>Write to <a href={`mailto:${email}`}>{email}</a>. Please say how to repeat it, and give us time to fix it before you tell others.</p>
          ) : (
            <p>The owner of this installation has not set a contact address yet. Tell the person who gave you access.</p>
          )}
        </div>
      </Band>
    </>
  );
}
