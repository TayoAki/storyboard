import type { IconName } from "@/components/ui/Icon";

export type FeatureLink = { slug: string; name: string; line: string; icon: IconName };

/** One entry per page in app/(site)/features. The order is the order on the page. */
export const FEATURE_GROUPS: { title: string; line: string; features: FeatureLink[] }[] = [
  {
    title: "Decide what happens",
    line: "Say it once, check it, then let it run.",
    features: [
      { slug: "rules", name: "Rules", line: "Which emails, what to do with them, and how much to trust it.", icon: "filter" },
      { slug: "plain-english", name: "Rules in plain English", line: "Describe a rule in a sentence and check what comes back.", icon: "zap" },
      { slug: "test-lab", name: "Test lab", line: "See what your rules would do before they do it.", icon: "eye" },
      { slug: "leads", name: "Website leads", line: "Answer a new enquiry at once, in your own words.", icon: "send" },
    ],
  },
  {
    title: "Keep the last word",
    line: "Nothing important happens behind your back.",
    features: [
      { slug: "approvals", name: "Approvals", line: "Emails wait for your yes, with the text there to read and edit.", icon: "check-circle" },
      { slug: "undo", name: "Activity and undo", line: "What was done, why, and a button that puts it back.", icon: "undo" },
    ],
  },
  {
    title: "Answer people",
    line: "Know who is waiting, and get a head start on the reply.",
    features: [
      { slug: "replies", name: "Reply tracking", line: "Who you owe an answer, and who owes you one.", icon: "reply" },
      { slug: "drafting", name: "Reply drafts", line: "Drafts in your tone that use your facts. You press send.", icon: "edit" },
      { slug: "mail", name: "Mail", line: "Read, write and sort, with the app’s notes beside each email.", icon: "inbox" },
    ],
  },
  {
    title: "Clear the noise",
    line: "Less to look at, with nothing thrown away.",
    features: [
      { slug: "senders", name: "Senders", line: "Who fills your inbox, and how to stop them.", icon: "users" },
      { slug: "cold-email", name: "Cold email", line: "Sales mail from strangers, set aside. People you know are left alone.", icon: "shield" },
      { slug: "cleanup", name: "Clean up", line: "Archive old mail in bulk, after a preview.", icon: "archive" },
      { slug: "digests", name: "Digests", line: "One email that sums up what was handled.", icon: "mail" },
    ],
  },
];

export const FEATURES: FeatureLink[] = FEATURE_GROUPS.flatMap((group) => group.features);
export const featureBySlug = (slug: string) => FEATURES.find((feature) => feature.slug === slug);

export type SiteLink = { href: string; label: string };
export const HEADER_LINKS: SiteLink[] = [
  { href: "/features", label: "What it does" },
  { href: "/safety", label: "How it stays safe" },
  { href: "/use-cases", label: "Examples" },
  { href: "/pricing", label: "Pricing" },
  { href: "/help", label: "Help" },
];

export const FOOTER_GROUPS: { title: string; links: SiteLink[] }[] = [
  { title: "Product", links: [{ href: "/features", label: "What it does" }, { href: "/use-cases", label: "Examples" }, { href: "/pricing", label: "Pricing" }, { href: "/changelog", label: "Changes" }] },
  { title: "Straight answers", links: [{ href: "/safety", label: "How it stays safe" }, { href: "/accuracy", label: "How accurate it is" }, { href: "/limits", label: "What it cannot do" }, { href: "/security", label: "Security" }] },
  { title: "Help", links: [{ href: "/help", label: "Help centre" }, { href: "/status", label: "Status" }, { href: "/contact", label: "Contact" }] },
  { title: "About", links: [{ href: "/about", label: "About" }, { href: "/privacy", label: "Privacy (draft)" }, { href: "/terms", label: "Terms (draft)" }] },
];

/** Every fixed public address, for the sitemap. Articles and examples are added from their own lists. Drafts are left out. */
export const STATIC_PAGES = ["/", "/features", ...FEATURES.map((feature) => `/features/${feature.slug}`), "/use-cases", "/safety", "/security", "/accuracy", "/limits", "/pricing", "/about", "/contact", "/changelog", "/status", "/help"];
