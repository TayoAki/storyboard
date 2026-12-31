import { may, refusal, type Need } from "@app/core";
import { Alert } from "@/components/ui";
import { currentMember } from "@/lib/account";

/** Says beforehand what this person's role will be refused on the page. Only a courtesy: the server refuses it anyway. Viewers have the banner above every screen. */
export async function RoleNote({ need }: { need: Need }) {
  const actor = (await currentMember())?.actor;
  if (!actor || actor.role === "viewer" || may(actor, need)) return null;
  const words = need === "send" ? "Only the owner and admins can send from this mailbox, and a tool call counts as sending. You can still reject what a rule prepared, in the review queue." : `${refusal(actor, need)} You can look at everything here.`;
  return <div style={{ marginBottom: "var(--s-4)" }}><Alert title="Your role">{words}</Alert></div>;
}
