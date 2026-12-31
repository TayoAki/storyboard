import { LeadDemo } from "@/components/site/demos/LeadDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Website leads", description: "When your website form reports an enquiry, the app can send that person your own reply at once, within strict limits.", path: "/features/leads" });

export default function LeadsPage() {
  return (
    <FeaturePage
      slug="leads"
      title="Answer a new enquiry while it is still warm"
      lead="When your website form tells you about a new enquiry, the app can send that person your reply straight away. Your words, one reply per person, up to a daily limit you set."
      demo={<LeadDemo />}
      how={
        <>
          <p>Tell the rule which address your form sends from. Write the reply once, with a place for the person’s name and company. When a notification arrives, the app reads the person’s address from it and fills in the reply.</p>
          <h3>Why it is allowed to send</h3>
          <p>This is the one rule made to send email without asking each time. So all of these must be true: the notification came from the address you named, that address is genuine, the person was not emailed before, and today’s limit is not reached.</p>
          <h3>Everything else waits</h3>
          <p>If one of the checks fails, the reply stops in your review queue. The AI can also look for enquiries in other email if you ask it to. Those always wait for you.</p>
        </>
      }
      know={[
        { term: "Anyone can type any address into a form", detail: "So your reply may reach someone who never wrote to you. Keep it harmless to a stranger, and leave out prices and private links." },
        { term: "The form must send you an email", detail: "The app reads notifications in your mailbox. It does not connect to your form tool." },
        { term: "One first reply", detail: "This rule writes to each person once. Follow-ups are a separate thing you write and switch on, and they end at the first answer." },
        { term: "Not yet proven on real mail", detail: "The checks are tested automatically and in the practice mailbox. The Gmail connection has not been tried on a live mailbox." },
      ]}
      help={["answer-website-leads", "trust-levels", "review-queue"]}
    />
  );
}
