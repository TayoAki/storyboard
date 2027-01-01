import { ensureCategories, getBlockRuleState, getDb, listArchiveBatches, listCategories, listSenders, MAX_BLOCKED_SENDERS, MAX_SENDERS_LISTED } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { IntroCard } from "@/components/IntroCard";
import { ApiButton } from "@/components/Buttons";
import { ArchiveBatches } from "@/components/senders/ArchiveBatches";
import { SendersView } from "@/components/senders/SendersView";
import { Alert, EmptyState, Grid, LinkButton, PageHeader, Stack, StatCard } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function SendersPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  await ensureCategories(db, account.id);
  const [categories, senders, rule, batches] = await Promise.all([listCategories(db, account.id), listSenders(db, account.id), getBlockRuleState(db, account.id), listArchiveBatches(db, account.id, 5)]);

  const recent = senders.reduce((sum, sender) => sum + sender.recent, 0);
  const suggested = senders.filter((sender) => sender.suggestion).length;
  const unsubscribed = senders.filter((sender) => sender.status === "unsubscribed").length;
  const ruleBroken = rule.blocked > 0 && (!rule.exists || !rule.enabled || rule.inRule !== rule.blocked);

  return (
    <>
      <PageHeader
        title="Bulk unsubscribe"
        description="Who fills your inbox, and a way to stop the ones you do not want."
        actions={<><HelpLink article="unsubscribe-and-stop-senders" /><LinkButton href="/categories">Categories</LinkButton></>}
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
        {senders.length >= MAX_SENDERS_LISTED && (
          <Alert tone="info" title={`Showing your ${MAX_SENDERS_LISTED} busiest senders`}>
            Quieter senders are counted but not listed.
          </Alert>
        )}
        {senders.length === 0 ? (
          <EmptyState
            icon="users"
            title="No senders yet"
            description="As soon as the app handles an email, its sender shows up here with how often they write and what happened to their emails."
            action={<LinkButton href="/sandbox">Deliver a test email</LinkButton>}
          />
        ) : (
          <>
            {/* The list comes first: what appears above it would move a button from under somebody's finger. */}
            <SendersView senders={senders} categories={categories} />
            <ArchiveBatches batches={batches} />
            <Grid min={180}>
              <StatCard label="Senders" value={senders.length.toLocaleString("en")} hint={`${recent.toLocaleString("en")} emails in the last 30 days`} />
              <StatCard label="Worth a look" value={suggested} hint="Frequent and mostly archived" />
              <StatCard label="Unsubscribed" value={unsubscribed} hint="Marked by you" />
              <StatCard label="Not shown" value={rule.blocked} hint={`New emails archived · up to ${MAX_BLOCKED_SENDERS}`} />
            </Grid>
          </>
        )}
      </Stack>
    </>
  );
}
