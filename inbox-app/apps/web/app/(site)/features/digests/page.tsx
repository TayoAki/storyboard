import { DigestDemo } from "@/components/site/demos/DigestDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Digests", description: "An email to yourself that sums up what was handled, what waits, and what your rules saved for later.", path: "/features/digests" });

export default function DigestsPage() {
  return (
    <FeaturePage
      slug="digests"
      title="One email instead of thirty"
      lead="An email to yourself, when you want it, that says what was handled, what is waiting for you, and what your rules saved to read later."
      demo={<DigestDemo />}
      how={
        <>
          <p>Give a rule the action “Add it to your digest”. Its emails skip the inbox and appear as a list in the next digest. Good for notices you want to know about but not one by one.</p>
          <h3>Shape it</h3>
          <p>Pick the days, the time, the rules and the sections. You can have up to ten digests, such as a short one each morning and a longer one on Mondays.</p>
          <h3>Nothing invented</h3>
          <p>A digest is put together from the app’s own records, without AI. A day with nothing to report is skipped unless you want it anyway.</p>
        </>
      }
      know={[
        { term: "Only to you", detail: "A digest goes to your own address and nowhere else." },
        { term: "Subjects, not contents", detail: "It lists who wrote and the subject. Open the email for the rest." },
        { term: "If a digest is off", detail: "Emails saved for it stay out of the inbox and wait on the Digests screen until a digest takes them or you put them back." },
        { term: "Sent through your mailbox", detail: "It is an ordinary email from your account, so it has the same limits. This has not been tried on a live Gmail account." },
      ]}
      help={["digests", "actions"]}
    />
  );
}
