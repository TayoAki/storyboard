import { currentChoices, getAccountSettings, getDb, getOnboarding, listLabRuns, listRules, listSenders, senderVolumes } from "@app/db";
import { Suspense } from "react";
import { OnboardingFlow } from "@/components/onboarding/OnboardingFlow";
import { isSuggested } from "@/components/senders/filters";
import { displayName } from "@/components/senders/types";
import { EmptyState, LinkButton } from "@/components/ui";
import { currentAccount } from "@/lib/account";
import "@/components/onboarding/onboarding.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up · Inbox app" };

/** As many senders as can be judged at a glance. */
const SENDERS = 5;

export default async function OnboardingPage() {
  const account = await currentAccount();
  // The setup is about a mailbox, and this screen has no menu to find one from.
  if (!account) return <EmptyState icon="mail" title="Add a mailbox first" description="The setup is about one mailbox." action={<LinkButton href="/accounts" variant="primary">Add a mailbox</LinkButton>} />;
  const db = getDb();
  const [progress, rules, settings, runs, senders, volumes] = await Promise.all([
    getOnboarding(db, account.id), listRules(db, account.id), getAccountSettings(db, account.id), listLabRuns(db, account.id, 5), listSenders(db, account.id), senderVolumes(db, account.id, 90),
  ]);
  // Only those the app can ask by itself: a page to open would lead away from here.
  const unread = senders
    .filter((sender) => sender.unsubscribeWay === "one_click" || sender.unsubscribeWay === "email")
    .flatMap((sender) => { const volume = volumes[sender.id]; return volume ? [{ ...sender, emails: volume.emails, read: volume.read, readKnown: volume.readKnown }] : []; })
    .filter(isSuggested)
    .sort((a, b) => b.emails - a.emails)
    .slice(0, SENDERS)
    .map((sender) => ({ id: sender.id, name: displayName(sender), emails: sender.emails, read: sender.readKnown > 0 ? sender.read : null }));

  return (
    <Suspense>
      <OnboardingFlow
        provider={account.provider}
        name={settings.displayName?.trim().split(/\s+/)[0] || null}
        progress={{ step: progress.step, role: progress.role, completed: Boolean(progress.completedAt) }}
        choices={currentChoices(rules, account.id, Boolean(progress.completedAt))}
        unread={unread}
        runId={runs.find((run) => run.kind === "recent" && run.ruleScope === "all")?.id ?? null}
      />
    </Suspense>
  );
}
