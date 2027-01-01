import { getDb, setupSteps } from "@app/db";
import { SETUP, setupCount } from "@/components/onboarding/setup";
import { SetupRing } from "@/components/onboarding/SetupCard";
import { Badge, Icon, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up · Inbox app" };

/** What is left to set up, each with the screen that does it. A step ticks itself once it is done. */
export default async function SetupPage() {
  const account = await currentAccount();
  if (!account) return null;
  const done = await setupSteps(getDb(), account.id);
  const count = setupCount(done);
  const next = SETUP.find((step) => !done[step.id]);
  return (
    <>
      <PageHeader title={next ? "Finish setting up" : "You are all set"} description={next ? "A few minutes now, and your inbox looks after itself." : "Your inbox looks after itself from here. Any step can be changed later."} />
      <div className="setup-progress"><SetupRing done={count} total={SETUP.length} />{count} of {SETUP.length} done</div>
      <ol className="setup-steps">
        {SETUP.map((step) => (
          <li key={step.id} data-done={done[step.id] || undefined}>
            <Icon name={done[step.id] ? "check-circle" : step.icon} size={22} />
            <div><h2>{step.title}</h2><p>{step.text}</p></div>
            {done[step.id] ? <Badge tone="good">Done</Badge> : <LinkButton href={step.href} variant={step === next ? "primary" : "secondary"}>{step.action}</LinkButton>}
          </li>
        ))}
      </ol>
    </>
  );
}
