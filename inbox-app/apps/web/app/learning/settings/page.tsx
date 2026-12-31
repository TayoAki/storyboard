import { getDb, getMailboxWatch, listWatchGaps, watchEverySeconds } from "@app/db";
import Link from "next/link";
import { WatchSettings } from "@/components/learning/WatchControls";
import { Card, DateTime, PageHeader, SimpleTable, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Learning settings · Inbox app" };

export default async function LearningSettingsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [watch, gaps] = await Promise.all([getMailboxWatch(db, account.id), listWatchGaps(db, account.id)]);
  const every = watchEverySeconds(account.provider);
  const list = { margin: 0, paddingLeft: "var(--s-4)" };
  return (
    <>
      <PageHeader eyebrow={<Link href="/learning">Learning</Link>} title="Learning settings" description="What is watched, and what may happen without asking you." />
      <Stack gap={5}>
        <WatchSettings key={`${watch.enabled}-${watch.autoLearn}`} enabled={watch.enabled} autoLearn={watch.autoLearn} />
        <Card title="What is watched">
          <Stack gap={3}>
            <div>About every {every >= 60 ? `${every / 60} minutes` : `${every} seconds`} the app asks your mailbox what changed since the last time. It uses only these changes:</div>
            <ul style={list}>
              <li><strong>A label taken off</strong> that a rule had added, an email <strong>moved back to the inbox</strong> or <strong>out of spam</strong>: the rule was wrong about this sender. Suggested after 2 conversations.</li>
              <li><strong>A rule’s label added</strong> to an email the rule had not matched: it should have. Suggested after 3 conversations.</li>
              <li>The same for the <strong>cold-email label</strong> (suggested at once), and a label named like one of your <strong>sender categories</strong> (after 2 conversations).</li>
              <li><strong>Archiving</strong> and <strong>marking as spam</strong> are listed, but nothing is learned from them.</li>
            </ul>
            <div>It keeps the sender, the subject and what changed, for 90 days. It does not keep the text of any email. Reading, starring and deleting are not looked at.</div>
          </Stack>
        </Card>
        <Card title="How it tells your changes from its own">
          <Stack gap={3}>
            <div>Everything the app changes in your mailbox is written down first. A change that matches that record is the app’s own and is ignored, however late it shows up. When it is not certain, nothing is learned.</div>
            <div className="ui-muted">Another app connected to your mailbox looks the same as you do. If one adds or removes your rules’ labels, turn this off, or keep suggestions on “ask me”. Labels that a filter in Gmail puts on new mail as it arrives are not counted.</div>
          </Stack>
        </Card>
        {gaps.length > 0 && (
          <Card flush title="Times that were missed" description="A mailbox keeps its history for a limited time, in Gmail usually about a week. After a longer pause the app starts again from now.">
            <SimpleTable caption="Times that were missed" columns={[{ header: "From" }, { header: "To" }]} rows={gaps.map((gap) => ({ key: gap.id, cells: [gap.fromAt ? <DateTime key="f" value={gap.fromAt} /> : "Not known", <DateTime key="t" value={gap.toAt} />] }))} />
          </Card>
        )}
        {account.provider !== "sandbox" && <p className="ui-muted" style={{ margin: 0 }}>Reading a Gmail mailbox’s history is written from the provider’s documentation and has not been tried against a live mailbox yet.</p>}
      </Stack>
    </>
  );
}
