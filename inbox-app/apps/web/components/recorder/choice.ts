import type { NotetakerUse } from "@app/db";
import { devLoginEnabled } from "@/lib/auth/policy";

/** What the settings offer. Customers never see a choice that this server does not have; whoever is trying the app out does, with what is missing. */
export function notetakerChoice(use: NotetakerUse): { no: string | null } | null {
  if (!use.ready) return devLoginEnabled() ? { no: "Not set up on this server yet: it needs RECALL_API_KEY. You see this because the test sign-in is on." } : null;
  return { no: use.inPlan ? null : "Your plan does not include the notetaker." };
}
