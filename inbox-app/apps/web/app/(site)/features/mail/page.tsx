import { MailDemo } from "@/components/site/demos/MailDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Mail", description: "Read, search, sort and write email, and see what your rules did with each conversation.", path: "/features/mail" });

export default function MailPage() {
  return (
    <FeaturePage
      slug="mail"
      title="Your mail, with the app’s notes in the margin"
      lead="Read, search, sort and write without leaving the app. Beside each conversation you see what your rules did, what they plan to do, and what is waiting for you."
      demo={<MailDemo />}
      how={
        <>
          <p>The mail screen has your inbox, starred, drafts, sent, archive and labels, with search and keyboard shortcuts. Changes you make by hand are listed with an Undo.</p>
          <h3>Writing</h3>
          <p>Drafts save as you type. After you press Send, you have 10 seconds to change your mind, or up to 30 if you set it so. You can also send later, up to 24 hours ahead.</p>
          <h3>A last look before it goes</h3>
          <p>The app speaks up when there is no subject, when you mention a file but attached none, or when someone from outside the conversation is about to receive it.</p>
          <h3>Careful by design</h3>
          <p>Emails are shown as text until you ask for their design. Pictures from outside are not loaded until you say so, and then this app fetches them, not your browser. A link that pretends to go somewhere else is pointed out.</p>
        </>
      }
      know={[
        { term: "Text only", detail: "Designed newsletters look plain here. Open them in your usual mail program if you want the layout." },
        { term: "Tried on the practice mailbox only", detail: "Reading and sending through a connected Gmail account has not been tried on a live mailbox yet." },
        { term: "No Bcc yet", detail: "You can use To and Cc." },
        { term: "One mailbox at a time", detail: "Switch between mailboxes from the menu. There is no combined inbox." },
        { term: "Files", detail: "Up to 10 files and 15 MB for one email. Programs and scripts are refused." },
      ]}
      help={["read-and-sort-mail", "write-and-send", "keyboard-shortcuts", "mail-labels"]}
    />
  );
}
