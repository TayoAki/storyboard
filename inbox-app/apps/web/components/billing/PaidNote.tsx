import { billingSetup, getDb, paidByPerson } from "@app/db";
import { Alert, DateTime } from "@/components/ui";

/**
 * On the screens where a person and a company part ways: what happens to the
 * plan they pay for. Nothing when they pay for none. The ending itself is not
 * done here but by the database and the worker (packages/db/src/billing).
 */
export async function PaidNote({ userId, companyId, when }: { userId: string; /** Only this one. */ companyId?: string; when: "close" | "leave" | "hand_over" }) {
  const paid = (await paidByPerson(getDb(), userId)).filter((entry) => !companyId || entry.companyId === companyId);
  if (!paid.length) return null;
  const WHAT = {
    close: "Closing your account cancels it at once, so it is not renewed. If you come back within the waiting time it stays cancelled until you choose to keep it. When your account is deleted, it ends for good.",
    leave: "Leaving cancels it: you are not charged again. The company keeps it until the time you paid for is over, and somebody else can buy a plan then.",
    hand_over: "Handing over cancels it: you are not charged again. The company keeps it until the time you paid for is over, and the new owner can buy a plan then.",
  } as const;
  return (
    <Alert tone="warn" title={paid.length === 1 ? `You pay for ${paid[0]!.planName ?? "a plan"}` : "You pay for plans"}>
      <ul style={{ margin: "0 0 var(--s-2)", paddingLeft: "1.2em" }}>
        {paid.map((entry) => <li key={entry.companyId + entry.planName} style={{ overflowWrap: "anywhere" }}>{entry.planName ?? "A plan"} for {entry.company}{entry.endsAt ? <>, ends on <DateTime value={entry.endsAt} dateOnly /></> : entry.periodEnd ? <>, paid until <DateTime value={entry.periodEnd} dateOnly /></> : null}</li>)}
      </ul>
      {WHAT[when]}{when === "close" && " Your invoices stay at Stripe. If Stripe cannot be reached, closing goes on all the same, and the app keeps trying to cancel until Stripe confirms it."}
      {!billingSetup().on && " Payments are not set up on this server just now, so whoever runs it may have to cancel at Stripe."}
    </Alert>
  );
}
