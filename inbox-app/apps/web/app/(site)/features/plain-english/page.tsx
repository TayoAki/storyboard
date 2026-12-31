import { PlainEnglishDemo } from "@/components/site/demos/PlainEnglishDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Rules in plain English", description: "Write what you want in a sentence and get a rule to check. The assistant proposes. You decide.", path: "/features/plain-english" });

export default function PlainEnglishPage() {
  return (
    <FeaturePage
      slug="plain-english"
      title="Describe the rule. Check what comes back."
      lead="Write what you want the way you would tell a colleague. You get a proposal, spelled out, and nothing exists until you accept it."
      demo={<PlainEnglishDemo />}
      how={
        <>
          <p>The Assistant screen has two parts. One turns a request into a rule. The other answers questions about your rules and what happened to an email, such as “why was this archived?”</p>
          <h3>You approve every change</h3>
          <p>The assistant cannot change anything itself. It shows the full rule, points out what it was unsure about, and waits. You can ask for changes, edit it by hand, or throw it away.</p>
          <h3>It asks for what it does not know</h3>
          <p>If your request needs an address you did not give, such as your bookkeeper’s, you fill it in.</p>
        </>
      }
      know={[
        { term: "It needs an AI service", detail: "Whoever runs this installation has to set a key for one. Without it, build rules by hand or start from a template." },
        { term: "There is a daily limit", detail: "The assistant takes up to 200 requests a day for each mailbox." },
        { term: "What the AI is sent", detail: "Your request, your rules, and for questions about past email, recent senders, subjects and what was done. Not the text of those emails." },
        { term: "Changing a rule", detail: "Ask to change a rule and check the proposal carefully: it is a suggestion like any other." },
      ]}
      help={["describe-a-rule", "create-a-rule", "what-the-ai-sees"]}
    />
  );
}
