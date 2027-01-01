import { ensureCategories, getBlockRuleState, getDb, listArchiveBatches, listCategories, listSenders, MAX_SENDERS_LISTED, senderVolumes } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { IntroCard } from "@/components/IntroCard";
import { ApiButton } from "@/components/Buttons";
import { periodFrom } from "@/components/senders/filters";
import { SendersView } from "@/components/senders/SendersView";
import { Alert, EmptyState, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function SendersPage({ searchParams }: { searchParams: Promise<{ days?: string | string[] }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureCategories(db, account.id);
  const period = periodFrom((await searchParams).days, "90");
  const [categories, everyone, volumes, rule, batches] = await Promise.all([
    listCategories(db, account.id), listSenders(db, account.id), senderVolumes(db, account.id, period === "all" ? null : Number(period)), getBlockRuleState(db, account.id), listArchiveBatches(db, account.id),
  ]);
  const senders = everyone.flatMap((sender) => {
    const volume = volumes[sender.id];
    return volume ? [{ ...sender, emails: volume.emails, read: volume.read, readKnown: volume.readKnown }] : [];
  });
  const ruleBroken = rule.blocked > 0 && (!rule.exists || !rule.enabled || rule.inRule !== rule.blocked);

  return (
    <>
      <PageHeader
        title="Bulk unsubscribe"
        actions={<><HelpLink article="unsubscribe-and-stop-senders" /><LinkButton href="/cleanup" icon="archive">Bulk archive</LinkButton></>}
      />
      <IntroCard id="senders" icon="mail" title="Get rid of the mail you never read" href="/help/unsubscribe-and-stop-senders">Go down the list and keep or stop each sender. Their old emails can go with them.</IntroCard>
      <Stack gap={5}>
        {ruleBroken && (
          <Alert
            tone="warn"
            title={!rule.exists ? "The rule that hides these senders was deleted" : !rule.enabled ? "The rule that hides these senders is turned off" : "The rule that hides these senders is out of date"}
            actions={<ApiButton url="/api/senders/rule">Turn it back on</ApiButton>}
          >
            You chose to stop seeing {rule.blocked} sender{rule.blocked === 1 ? "" : "s"}, but their new emails are reaching your inbox.
          </Alert>
        )}
        {everyone.length >= MAX_SENDERS_LISTED && (
          <Alert tone="info" title={`Showing your ${MAX_SENDERS_LISTED} busiest senders`}>
            Quieter senders are counted but not listed.
          </Alert>
        )}
        {everyone.length === 0 ? (
          <EmptyState
            icon="users"
            title="No senders yet"
            description="As soon as the app handles an email, its sender shows up here with how often they write and what happened to their emails."
            action={<LinkButton href="/sandbox">Deliver a test email</LinkButton>}
          />
        ) : (
          <SendersView senders={senders} categories={categories} batches={batches} period={period} />
        )}
      </Stack>
    </>
  );
}
