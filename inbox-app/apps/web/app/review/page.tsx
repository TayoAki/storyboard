import { getDb, listReviewItems } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { AutoRefresh } from "@/components/Buttons";
import { ReviewQueue } from "@/components/review/ReviewQueue";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const account = await currentAccount();
  if (!account) return null;
  const items = await listReviewItems(getDb(), account.id);

  return (
    <>
      <AutoRefresh seconds={5} />
      <PageHeader
        title="Review queue"
        description={items.length > 0 ? `${items.length} ${items.length === 1 ? "action is" : "actions are"} waiting. Nothing here runs until you approve it.` : "Actions that will not run until you approve them."}
        actions={<HelpLink article="review-queue" />}
      />
      {items.length === 0 ? (
        <EmptyState
          icon="check-circle"
          title="Nothing is waiting for you"
          description="Two kinds of action stop here: an email the app wants to send when the rule does not allow sending on its own (or the lead did not come from a trusted sender), and anything the AI was not sure about. Rules set to “suggest only” send everything here."
          action={<LinkButton href="/rules">See your rules</LinkButton>}
        />
      ) : (
        <ReviewQueue items={items} from={account.email} />
      )}
    </>
  );
}
