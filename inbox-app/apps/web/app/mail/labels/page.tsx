import { countLabels, getDb, mailReaderFor, type LabelCounts } from "@app/db";
import Link from "next/link";
import { Suspense } from "react";
import { HelpLink } from "@/components/help/HelpLink";
import { mailHref } from "@/components/mail/types";
import { Card, EmptyState, ErrorState, Icon, LinkButton, PageHeader, SimpleTable, Skeleton } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Labels · Inbox app" };

/** Hundreds of conversations read to count labels. A real mailbox is read over the network, so fewer. */
const PAGES = { sandbox: 20, other: 3 };

/** Every label of the mailbox, how many conversations carry it, and a link to them. */
export default async function LabelsPage() {
  const account = await currentAccount();
  if (!account) return null;
  return (
    <>
      <PageHeader eyebrow="Mail" title="Labels" description="Open a label to see its conversations. To add one, press l on a conversation." actions={<><HelpLink article="mail-labels" /><LinkButton href="/mail" icon="arrow-left">Back to mail</LinkButton></>} />
      <Suspense fallback={<Card><Skeleton lines={6} /></Card>}>
        <LabelTable load={async () => countLabels(mailReaderFor(getDb(), account), { maxPages: account.provider === "sandbox" ? PAGES.sandbox : PAGES.other })} />
      </Suspense>
    </>
  );
}

async function LabelTable({ load }: { load: () => Promise<LabelCounts> }) {
  let counts: LabelCounts;
  try {
    counts = await load();
  } catch (cause) {
    console.error("[mail] could not count labels", cause);
    return <ErrorState title="The labels could not be loaded" message="The mailbox could not be read just now. Check that it is connected, then try again." />;
  }
  if (counts.labels.length === 0) return <EmptyState icon="tag" title="No labels yet" description="Give a conversation a label, or let a rule do it, and it shows up here." action={<LinkButton href="/mail">Open mail</LinkButton>} />;
  const number = (n: number) => `${n.toLocaleString("en")}${counts.complete ? "" : "+"}`;
  return (
    <Card flush title={`${counts.labels.length} ${counts.labels.length === 1 ? "label" : "labels"}`} description={counts.complete ? undefined : `Counted in your newest ${counts.scanned.toLocaleString("en")} conversations. Older ones are not in the numbers.`}>
      <SimpleTable
        caption="Labels and how many conversations carry each"
        columns={[{ header: "Label" }, { header: "Conversations", align: "right" }, { header: "Unread", align: "right" }]}
        rows={counts.labels.map((label) => ({
          key: label.name,
          cells: [
            <Link key="l" href={mailHref({ view: "all", label: label.name })} style={{ display: "inline-flex", alignItems: "center", gap: "var(--s-2)", overflowWrap: "anywhere" }}><Icon name="tag" size={16} />{label.name}</Link>,
            number(label.conversations),
            label.unread > 0 ? <Link key="u" href={mailHref({ view: "all", label: label.name, unread: true })} aria-label={`${label.unread} unread labelled ${label.name}`}>{number(label.unread)}</Link> : number(0),
          ],
        }))}
      />
    </Card>
  );
}
