import { DraftingDemo } from "@/components/site/demos/DraftingDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Reply drafts", description: "Reply drafts in your tone, using your saved replies and facts. They stay drafts until you send them.", path: "/features/drafting" });

export default function DraftingPage() {
  return (
    <FeaturePage
      slug="drafting"
      title="A draft that already sounds like you"
      lead="For the emails you choose, the app writes a reply and leaves it in your drafts. Tell it how you write and what is true about your business."
      demo={<DraftingDemo />}
      how={
        <>
          <p>Set your greeting, sign-off, tone and length. Add <strong>facts</strong> such as opening hours and prices, and <strong>saved replies</strong> for the questions you get every week. Only the few that fit an email are used for its draft.</p>
          <h3>Learn from your sent mail, if you want</h3>
          <p>The app can read a few emails you sent and describe how you write. It starts only when you ask, shows you the description, and uses it only after you accept it.</p>
          <h3>Attach the right file</h3>
          <p>Keep a price list or a form in Files and choose which rules attach it to their drafts. The AI has no say in which file goes along.</p>
          <h3>See why it said that</h3>
          <p>Every draft keeps a list of the facts and saved replies it was given.</p>
        </>
      }
      know={[
        { term: "Read every draft", detail: "In our tests, 3 of 30 drafts went along with something false in the email, by an automatic check. A person reading an earlier version found 8 of 30. Look closely at prices, dates and promises." },
        { term: "It may leave a fact out", detail: "Drafts used the right saved fact in 9 of 12 test cases." },
        { term: "Drafts are never sent for you", detail: "A rule can send only a fixed text you wrote. Words written by the AI always need you." },
        { term: "Plain text", detail: "Drafts have no bold text, links or pictures in the message." },
      ]}
      help={["reply-drafts", "facts-and-saved-replies", "learn-my-style", "attach-files"]}
    />
  );
}
