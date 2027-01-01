import { SendersDemo } from "@/components/site/demos/SendersDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Senders", description: "Every sender with their volume, unsubscribing in one press, and a way to stop seeing them.", path: "/features/senders" });

export default function SendersPage() {
  return (
    <FeaturePage
      slug="senders"
      title="See who fills your inbox, then stop them"
      lead="Everyone who writes to you, with how often and what became of it. Unsubscribe, stop seeing them, or clear what they already sent."
      demo={<SendersDemo />}
      how={
        <>
          <p>The list shows how many emails each sender wrote and how much of it you read. One press picks the ones you get a lot from and hardly open.</p>
          <h3>Unsubscribe</h3>
          <p>One press, and the app asks the sender to take you off their list. Some have only a page for it: that one opens for you to finish. Do many at once and the app lists the few that need you.</p>
          <h3>Stop seeing them</h3>
          <p>New emails from that sender get a label and go straight to the archive, whether or not they let you unsubscribe. You can change your mind at any time.</p>
          <h3>Categories</h3>
          <p>Sort senders into customers, suppliers, newsletters and your own groups, by hand or with the AI’s help. Rules can then act on a whole category.</p>
        </>
      }
      know={[
        { term: "Only email the app has handled", detail: "The counts start when the app does. They are not a history of your whole mailbox." },
        { term: "Unsubscribing depends on the sender", detail: "The app cannot check that they honour it. If they do not, use “Stop seeing them”." },
        { term: "Nothing is blocked or deleted", detail: "Their email still arrives. It just skips your inbox." },
        { term: "Sorting with AI", detail: "For categories the AI sees a sender’s name, address and up to five recent subjects, never the emails." },
      ]}
      help={["unsubscribe-and-stop-senders", "sender-categories"]}
    />
  );
}
