import { may, refusal, type Need } from "@app/core";
import { Alert } from "@/components/ui";
import { currentMember } from "@/lib/account";

/** Says at the top of a page what this person will be refused there, and what they can do. Nothing for those who may, or for a viewer, who has a banner of their own. */
export async function RightsNotice({ need, children }: { need: Need; children?: React.ReactNode }) {
  const actor = (await currentMember())?.actor;
  if (!actor || actor.role === "viewer" || may(actor, need)) return null;
  return <Alert tone="info" title={refusal(actor, need)}>{children}</Alert>;
}
