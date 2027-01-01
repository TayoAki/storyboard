import { SectionNav } from "@/components/ui";

const FIND = [
  { href: "/mail/search", label: "Search" },
  { href: "/mail/searches", label: "Saved searches" },
  { href: "/mail/snoozed", label: "Snoozed" },
  { href: "/mail/large", label: "Large mail" },
  { href: "/mail/old", label: "Old mail" },
  { href: "/mail/all", label: "All mailboxes" },
  { href: "/mail/focus", label: "Focus" },
];
const SETUP = [
  { href: "/mail/settings", label: "Reading" },
  { href: "/mail/settings/shortcuts", label: "Shortcuts" },
  { href: "/mail/settings/voice", label: "Voice" },
  { href: "/mail/tabs", label: "Inbox tabs" },
  { href: "/mail/signatures", label: "Signatures" },
  { href: "/mail/identities", label: "Send as" },
  { href: "/mail/vacation", label: "Vacation reply" },
  { href: "/mail/blocked", label: "Blocked senders" },
];
/** The screens for finding mail. */
export const FindNav = () => <SectionNav label="Find mail" links={FIND} />;
/** The screens for setting up the mail client. */
export const SetupNav = () => <SectionNav label="Mail settings" links={SETUP} />;
