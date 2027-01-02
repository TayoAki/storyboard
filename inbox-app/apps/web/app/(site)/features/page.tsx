import { Band, Hero, LinkIndex } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";
import { FEATURE_GROUPS } from "@/lib/site/nav";

export const generateMetadata = () => pageMeta({ title: "What it does", description: "Rules, approvals, undo, reply tracking, drafts and clean-up for your email. Each page has a working example.", path: "/features" });

const MORE = [
  { href: "/help/learn-from-corrections", name: "Learning", line: "When you move or relabel email in your own mail program, the app can suggest a better rule." },
  { href: "/help/notifications", name: "Slack and Telegram", line: "Be told when something waits for you. Bring your own Slack address or Telegram bot." },
  { href: "/help/attachments", name: "Attachments in your drive", line: "Files people send you, saved in the right folder of Google Drive or OneDrive." },
  { href: "/help/assistant-in-teams", name: "The assistant in Teams", line: "Ask about your mail in the chat with yourself in Microsoft Teams." },
  { href: "/help/rule-sets", name: "Rule sets", line: "Switch a group of rules on and off together, by hand or by date and hour." },
  { href: "/help/insights-and-usage", name: "Analytics and usage", line: "How much you get, from whom and how fast you answer, what the rules did, and how much AI was used." },
  { href: "/help/api-keys", name: "API", line: "Let your own scripts read activity, manage rules and work through the review queue." },
];

export default function FeaturesPage() {
  return (
    <>
      <Hero title="What it does" lead="Each page has a working example you can press and change. Most run the app’s own code on invented email." />
      {FEATURE_GROUPS.map((group) => (
        <Band key={group.title} title={group.title} intro={group.line}>
          <LinkIndex items={group.features.map((feature) => ({ href: `/features/${feature.slug}`, name: feature.name, line: feature.line }))} />
        </Band>
      ))}
      <Band title="Also in the app" intro="Smaller things, explained in the help centre.">
        <LinkIndex items={MORE} />
      </Band>
    </>
  );
}
