import { TestLabDemo } from "@/components/site/demos/TestLabDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Test lab", description: "Try your rules on recent email or one you type. A dry run changes nothing and sends nothing.", path: "/features/test-lab" });

export default function TestLabPage() {
  return (
    <FeaturePage
      slug="test-lab"
      title="See what would happen before it happens"
      lead="A dry run takes your recent email, or one you type yourself, and shows what your rules would do with each. It changes nothing and sends nothing."
      demo={<TestLabDemo />}
      how={
        <>
          <p>Choose between 10 and 200 recent emails and test all your rules or just one. For each email you see which rule matched, why, what would run, what would ask first, and any draft the AI would write.</p>
          <h3>Then use it on the same emails</h3>
          <p>If you like the result, apply your rules to the emails nothing has handled yet. You are told how many would send something before you confirm. Everything that can be undone still can be.</p>
          <h3>Try one email</h3>
          <p>Paste or type an email to see how it would be handled. You can also pretend its sender is forged, to check that the rule stops.</p>
        </>
      }
      know={[
        { term: "A dry run uses AI", detail: "If a rule needs the AI, so does its test. The run shows how much it used, and it counts toward your daily budget." },
        { term: "Up to 200 emails", detail: "That is the most one run looks at, newest first." },
        { term: "The AI can answer differently next time", detail: "Asked twice about the same email, it usually gives the same answer, but not always." },
        { term: "Applying is real", detail: "The dry run is a rehearsal. “Apply to these emails” is not. Sent email cannot be undone." },
      ]}
      help={["test-your-rules", "rule-did-not-match", "trust-levels"]}
    />
  );
}
