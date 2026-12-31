import Link from "next/link";
import { RulesDemo } from "@/components/site/demos/RulesDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Rules", description: "Rules sort, label, archive, answer and forward email. Each one says which emails, what to do, and how much to trust it.", path: "/features/rules" });

export default function RulesPage() {
  return (
    <FeaturePage
      slug="rules"
      title="Tell it once, in rules you can read"
      lead="A rule says which emails it is for, what to do with them, and how much it may do without you. You see it as one plain sentence before you save."
      demo={<RulesDemo />}
      how={
        <>
          <p>Rules are checked from the top of your list. The first one that fits handles the email. You can let a rule pass the email on, so the rules below it act as well.</p>
          <h3>Which emails</h3>
          <p>Go by sender, by words in the subject or text, by who was copied in, by the category you gave the sender, by what is attached, or by whether it is a mailing list or a calendar invitation. If that is not enough, describe the emails in a sentence and the AI decides. Exceptions always win.</p>
          <h3>What to do</h3>
          <p>Label, archive, file, star, mark read, mark as spam, draft a reply, send a fixed reply, forward to one address, notify you, set the sender’s category, or save it for a digest. Any of these can wait, for up to 90 days, and be called off if you reply, star or read the email first.</p>
          <h3>In a conversation</h3>
          <p>Say whether a rule should see every reply, only the first message, or stop once you have joined in.</p>
          <h3>How much to trust it</h3>
          <p>There are three levels: ask me first, do what can be undone, or also send on its own when the checks pass. A rule you build yourself starts by asking.</p>
        </>
      }
      know={[
        { term: "A word is only a word", detail: "A rule for “invoice” also catches a customer asking about an invoice. Try it in the test lab first, or add an exception." },
        { term: "The AI makes mistakes", detail: <>Rules decided by fixed conditions do what they say. Rules decided by the AI are right most of the time, not always. The results are on the <Link href="/accuracy">accuracy page</Link>.</> },
        { term: "One home per email", detail: "If two rules want to file the same email in different places, the higher one wins, and the other is recorded as skipped." },
        { term: "New email only", detail: "A new rule does not touch old email by itself. The test lab can apply your rules to recent email after showing you what would happen." },
      ]}
      help={["create-a-rule", "conditions", "actions", "trust-levels", "rule-order"]}
    />
  );
}
