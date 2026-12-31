import { RepliesDemo } from "@/components/site/demos/RepliesDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Reply tracking", description: "Two lists: people you owe a reply, and people who owe you one. With reminders, snooze and follow-up drafts.", path: "/features/replies" });

export default function RepliesPage() {
  return (
    <FeaturePage
      slug="replies"
      title="Know who is waiting for an answer"
      lead="Two lists. The people you still have to answer, and the people you are waiting on. A conversation moves between them as emails come and go."
      demo={<RepliesDemo />}
      how={
        <>
          <p>For each new email the AI decides whether the sender expects an answer from you, and gives its reason in one line. When you reply, the conversation moves to the other list. When it is finished, it leaves.</p>
          <h3>Reminders</h3>
          <p>Say after how many days something is due. Due conversations move to the top. You can also be told in Slack or Telegram, and snooze a conversation until a time you choose.</p>
          <h3>Following up</h3>
          <p>When someone has not answered, ask for a follow-up. It is written as a draft. You read it and send it.</p>
          <h3>In your own mail program</h3>
          <p>If you like, each tracked conversation carries a label such as “Needs reply” or “Waiting”, so you see it outside this app too.</p>
        </>
      }
      know={[
        { term: "The AI gets some wrong", detail: "In our test it gave the right answer for 87% of emails. When it was wrong, it more often listed something that needed no reply." },
        { term: "Your corrections stick", detail: "Mark a conversation as not needing a reply, or tell the app never to track a sender." },
        { term: "From now on", detail: "It follows email that arrives after the app is connected. It does not work through your old conversations." },
        { term: "Languages", detail: "The test set was in English, German, Spanish and French. Other languages are untested." },
      ]}
      help={["reply-tracking", "reminders", "status-labels"]}
    />
  );
}
