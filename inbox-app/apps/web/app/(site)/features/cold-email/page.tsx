import { ColdEmailDemo } from "@/components/site/demos/ColdEmailDemo";
import { FeaturePage } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";

export const generateMetadata = () => pageMeta({ title: "Cold email", description: "A filter for unasked-for sales email. People you know are never judged, and it can be undone.", path: "/features/cold-email" });

export default function ColdEmailPage() {
  return (
    <FeaturePage
      slug="cold-email"
      title="Sales mail from strangers, set aside"
      lead="A filter for sales email you never asked for. It judges only strangers. Anyone you have written to, kept or put in a category is left alone."
      demo={<ColdEmailDemo />}
      how={
        <>
          <p>Facts come first. If you have dealt with the sender, or it is a list or an automatic message, the matter is settled without the AI. Only when nothing is known does the AI read the email.</p>
          <h3>You choose what happens</h3>
          <p>Label it and leave it in the inbox, label and archive it, or have each one wait for your yes.</p>
          <h3>Put it right with one press</h3>
          <p>“Not cold” undoes what the filter did to that sender’s email and never judges them again. The screen shows how often you had to correct it.</p>
        </>
      }
      know={[
        { term: "It is off until you turn it on", detail: "Start with “Only label” for a week and see whether you agree with it." },
        { term: "A real enquiry can look like a pitch", detail: "A stranger asking to work with you is close to a stranger selling to you. Look through the results now and then." },
        { term: "Not a spam filter", detail: "Your mail service still does that job. This is for polite, unwanted sales email." },
        { term: "It uses AI for each stranger", detail: "That counts toward your daily budget. When the budget is used up, these emails are not judged." },
      ]}
      help={["cold-email", "unsubscribe-and-stop-senders"]}
    />
  );
}
