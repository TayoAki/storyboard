import { ApprovalsDemo } from "@/components/site/demos/ApprovalsDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Approvals", description: "Emails that would be sent, and anything the AI was unsure about, wait in a review queue with the text there to read and edit.", path: "/features/approvals" });

export default function ApprovalsPage() {
  return (
    <FeaturePage
      slug="approvals"
      title="Nothing important goes out without your yes"
      lead="When a rule wants to send something it may not send alone, or the AI was not sure, it stops in your review queue. You read it, change it, and say yes or no."
      demo={<ApprovalsDemo />}
      how={
        <>
          <p>Each waiting item shows the email it is about, who the message would go to, the exact words, and why it stopped. Edit the text and approve it, or reject it and the email stays as it is.</p>
          <h3>Approve many at once</h3>
          <p>Select several and decide together. If any of them sends email, you see every recipient and every text before you confirm.</p>
          <h3>Hear about it</h3>
          <p>Connect your own Slack or a Telegram bot to be told when something is waiting. Telegram messages can carry Approve and Reject buttons. Slack messages link to the review page. Neither contains the text of an email you received.</p>
        </>
      }
      know={[
        { term: "You can change the words, not the person", detail: "The recipient passed the safety checks, so it cannot be edited here. Reject it and write the email yourself if it should go elsewhere." },
        { term: "An approved email is gone", detail: "A sent email cannot be undone. Labels, filing and drafts can." },
        { term: "Items wait until you decide", detail: "There is no automatic yes after a while." },
        { term: "Telegram needs a public address", detail: "The Approve and Reject buttons work only when this installation can be reached over https." },
      ]}
      help={["review-queue", "notifications", "trust-levels"]}
    />
  );
}
