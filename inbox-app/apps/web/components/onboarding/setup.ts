import type { SetupStep } from "@app/db";
import type { IconName } from "@/components/ui/Icon";

/** The steps of setting up, in the order they help. Ends with an inbox that looks after itself. */
export const SETUP: { id: SetupStep; title: string; text: string; href: string; action: string; icon: IconName }[] = [
  { id: "rules", title: "Choose how your mail is sorted", text: "Say what should happen to newsletters, receipts, sales mail and the rest.", href: "/onboarding", action: "Start the setup", icon: "zap" },
  { id: "voice", title: "Teach it how you write", text: "So that a draft sounds like you and not like a robot.", href: "/rules/settings", action: "Set your voice", icon: "edit" },
  { id: "test", title: "See what it would do", text: "Try your rules on emails you already have. Nothing is changed.", href: "/lab", action: "Test your rules", icon: "eye" },
  { id: "unsubscribe", title: "Stop mail you never read", text: "Go through the senders that write the most and keep or stop each.", href: "/senders", action: "Go through senders", icon: "mail" },
];
export const setupCount = (done: Record<SetupStep, boolean>) => SETUP.filter((step) => done[step.id]).length;
