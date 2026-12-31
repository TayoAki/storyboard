import { getDb, listRoutedItems } from "@app/db";
import { RoutedCard } from "@/components/team/Approvals";
import { TeamHeader } from "@/components/team/TeamHeader";
import { EmptyState, LinkButton, Section, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Approvals · Team · Inbox app" };

/** The review queue seen as a team: who has to decide what. */
export default async function TeamApprovalsPage() {
  const page = await teamPage();
  if (!page) return null;
  const items = await listRoutedItems(getDb(), page.account.id, page.actor);
  const yours = items.filter((entry) => entry.yours);
  const others = items.filter((entry) => !entry.yours);
  const mayDecide = page.can("approve");
  return (
    <>
      <TeamHeader eyebrow="Team" title="Approvals" description="Actions that will not run until the right people have said yes. Anyone who may approve can reject." actions={<><LinkButton href="/team/approvals/history">Who decided what</LinkButton><LinkButton href="/team/approvals/rules">Who approves</LinkButton></>} />
      {items.length === 0 ? <EmptyState icon="check-circle" title="Nothing is waiting" /> : (
        <Stack gap={6}>
          {yours.length > 0 && <Section title="Waiting for you"><Stack gap={3}>{yours.map((entry) => <RoutedCard key={entry.item.id} entry={entry} mayDecide={mayDecide} />)}</Stack></Section>}
          {others.length > 0 && <Section title={yours.length ? "Waiting for someone else" : "Nothing here waits for you"}><Stack gap={3}>{others.map((entry) => <RoutedCard key={entry.item.id} entry={entry} mayDecide={mayDecide} />)}</Stack></Section>}
        </Stack>
      )}
    </>
  );
}
