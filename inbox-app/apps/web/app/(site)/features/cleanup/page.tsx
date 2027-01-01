import { CleanupDemo } from "@/components/site/demos/CleanupDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Clean up", description: "Archive, label or mark old email as read in bulk. Always a preview first, never a delete, and one undo for the whole run.", path: "/features/cleanup" });

export default function CleanupPage() {
  return (
    <FeaturePage
      slug="cleanup"
      title="Clear years of old mail, after a look"
      lead="Pick what is old enough to go. See exactly which conversations that covers. Then archive them in one run that you can undo in one press."
      demo={<CleanupDemo />}
      how={
        <>
          <p>Start from a suggestion such as “Old newsletters”, or set your own conditions: age, sender, label, unread, mailing lists, automatic mail. Starred conversations and ones you replied to are left alone unless you say otherwise.</p>
          <h3>Or by kind of sender</h3>
          <p>With your senders sorted into groups such as Newsletters or Receipts, one press archives everything a group sent that the app has handled. One undo puts it back.</p>
          <h3>The preview is the point</h3>
          <p>You see the conversations, the senders and the ages before anything changes. Each one is checked again just before it is moved. If it has new mail or a star by then, it is skipped.</p>
          <h3>On a schedule</h3>
          <p>A saved cleanup can run every week or every month. If a run would suddenly touch far more than last time, it stops and asks you.</p>
        </>
      }
      know={[
        { term: "It never deletes", detail: "A cleanup can archive, label or mark as read. That is all." },
        { term: "Limits", detail: "A preview looks at your 10,000 most recent conversations. One run changes up to 2,000, oldest first. Run it again for the rest." },
        { term: "Your storage stays the same", detail: "Archived email still takes up space in your mail account." },
      ]}
      help={["clean-up-old-mail", "mail-labels"]}
    />
  );
}
