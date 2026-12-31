import { UndoDemo } from "@/components/site/demos/UndoDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Activity and undo", description: "Each email the app handled is listed with what was done and why. Labels, filing, marks and drafts can be undone.", path: "/features/undo" });

export default function UndoPage() {
  return (
    <FeaturePage
      slug="undo"
      title="Everything on record, and a way back"
      lead="Every email the app looks at is listed with what was done, which rule did it, and why. If you do not like it, press Undo."
      demo={<UndoDemo />}
      how={
        <>
          <p>Undo puts the email back the way it was: back in the inbox, label off, star gone, draft removed. Undo one step, everything done to one email, or a whole cleanup or batch of archived email.</p>
          <h3>Open one to see the whole story</h3>
          <p>When it arrived, which rules were checked, what the AI said and how sure it was, who approved what, and what the result was.</p>
          <h3>When something fails</h3>
          <p>The Failures screen says what went wrong and whether it is safe to try again. If an email may or may not have been sent, the app never sends it again by itself. It asks you to look in your Sent folder first.</p>
        </>
      }
      know={[
        { term: "Sent email cannot be undone", detail: "No app can call an email back once it has left. That is why sending waits for you unless you allow it." },
        { term: "Undo needs the record", detail: "If you delete your data here, the record goes, and so does the undo for past actions." },
        { term: "Notifications stay sent", detail: "A Slack or Telegram message about an email cannot be taken back." },
        { term: "If you moved it yourself since", detail: "Undo restores what the app changed. Check the email if you have also filed it by hand." },
      ]}
      help={["activity-and-undo", "when-something-fails", "review-queue"]}
    />
  );
}
