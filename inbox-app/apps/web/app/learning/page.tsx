import { getDb, getMailboxWatch, listLearningItems, listSeenChanges, listWatchGaps } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { ChangeTable } from "@/components/learning/ChangeTable";
import { ItemList } from "@/components/learning/ItemList";
import { CheckNow, StartWatching } from "@/components/learning/WatchControls";
import { Alert, Card, DateTime, EmptyState, LinkButton, PageHeader, RelativeTime, Section, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Learning · Inbox app" };

export default async function LearningPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [watch, items, changes, gaps] = await Promise.all([getMailboxWatch(db, account.id), listLearningItems(db, account.id), listSeenChanges(db, account.id, { limit: 30 }), listWatchGaps(db, account.id, 1)]);
  const having = (...states: string[]) => items.filter((item) => states.includes(item.state));
  const [suggested, noticed, learned, turnedDown] = [having("suggested"), having("noticed"), having("learned"), having("dismissed", "undone")];
  const recentGap = gaps[0] && Date.now() - gaps[0].toAt.getTime() < 7 * 86_400_000 ? gaps[0] : null;

  return (
    <>
      {watch.enabled && <AutoRefresh seconds={5} />}
      <PageHeader
        title="Learning"
        description="When you fix something in your own mail program, the app can take the hint."
        actions={<><HelpLink article="learn-from-corrections" />{watch.enabled && <CheckNow />}<LinkButton href="/learning/settings" icon="settings">Settings</LinkButton></>}
      />
      <Stack gap={6}>
        {!watch.enabled && (
          <Card title={items.length + changes.length > 0 ? "Watching is off" : "Learn from what you do in your mail program"}>
            <Stack gap={3}>
              <div>
                Take a label off an email a rule had labelled, and the app notes that the rule was wrong about that sender. Add a rule’s label to an email it had missed, and the app notes that it should have matched. After a few times it suggests a change, and you decide.
              </div>
              <div className="ui-muted">Only labels, archiving and spam are looked at, starting now. What the app does itself is recognised and never counted.</div>
              <div><StartWatching /></div>
            </Stack>
          </Card>
        )}
        {watch.enabled && watch.error && <Alert tone="warn" title="The mailbox could not be read">{watch.error}. The app keeps trying. Nothing is lost as long as the mailbox still has its history.</Alert>}
        {recentGap && (
          <Alert tone="warn" title="Some time was missed">
            The mailbox no longer had its history{recentGap.fromAt ? <> from <DateTime value={recentGap.fromAt} /></> : null} to <DateTime value={recentGap.toAt} />, so anything you changed in between was not seen. Watching went on from there.
          </Alert>
        )}
        {watch.enabled && (
          <div className="ui-muted">
            {watch.checkedAt ? <>Last look <RelativeTime value={watch.checkedAt} />. </> : "The first look happens in a moment. "}
            {watch.startedAt && <>Watching since <DateTime value={watch.startedAt} />. </>}
            {watch.ownChanges > 0 && `${watch.ownChanges.toLocaleString("en")} ${watch.ownChanges === 1 ? "change was" : "changes were"} the app’s own and ignored.`}
          </div>
        )}

        <Section title="Suggested" description="Seen often enough to ask you about. Nothing changes until you say so.">
          {suggested.length > 0 ? <ItemList items={suggested} /> : <EmptyState compact icon="check-circle" title="No suggestions" description={noticed.length > 0 ? "A few things were noticed, but not often enough yet." : "Suggestions appear here after you correct the same thing a few times."} />}
        </Section>
        {learned.length > 0 && <Section title="Learned" description="In use now. Each can be undone."><ItemList items={learned} /></Section>}
        {noticed.length > 0 && <Section title="Noticed so far" description="Not enough to suggest anything yet."><ItemList items={noticed} /></Section>}
        <Card flush title="What you did in your mail program" description="The newest 30 changes that were not the app’s own.">
          <ChangeTable changes={changes} empty={watch.enabled ? "Change a label or archive something in your mail program, and it shows up here." : "Nothing is recorded while watching is off."} />
        </Card>
        {turnedDown.length > 0 && <Section title="Turned down" description="Not suggested again, unless you want them considered once more."><ItemList items={turnedDown} /></Section>}
      </Stack>
    </>
  );
}
