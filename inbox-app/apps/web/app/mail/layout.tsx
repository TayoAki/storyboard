import { may } from "@app/core";
import type { ReactNode } from "react";
import { MailRightsProvider } from "@/components/mail/Rights";
import { currentMember } from "@/lib/account";

/** Tells every mail screen what this person may do in the mailbox they are in. */
export default async function MailLayout({ children }: { children: ReactNode }) {
  const actor = (await currentMember())?.actor;
  return <MailRightsProvider value={{ act: may(actor, "act"), send: may(actor, "send"), mailbox: may(actor, "mailbox") }}>{children}</MailRightsProvider>;
}
