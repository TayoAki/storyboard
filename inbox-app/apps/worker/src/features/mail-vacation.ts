import { isPublicMailDomain, senderDomain, vacationSkip } from "@app/core";
import { absenceStillAllowed, automatedSenderReason, claimAbsenceReply, currentAbsence, isBlockedSender, listIdentities, noteAbsenceSkip } from "@app/db";
import { readOnly } from "@app/mail";
import { onMessage } from "../hooks";
import { findWrittenTo } from "./cold-email";

/**
 * Vacation replies. The text is the user's own and goes only to the person
 * who wrote, so no model has a part in it. Who gets one is decided by
 * `vacationSkip` in core; once per person and the daily cap are held by
 * `claimAbsenceReply`; sending is the engine's at-most-once "reply" action.
 */
onMessage("mail-vacation", async ({ engine, account, message, plan, reprocessed }) => {
  if (message.isOutbound || reprocessed) return;
  const { db } = engine;
  const absence = await currentAbsence(db, account.id);
  if (!absence) return;
  const email = message.from.email.trim().toLowerCase();
  const planned = plan?.matched ? plan.actions.filter((action) => !action.dropped) : [];
  const facts = {
    now: new Date(), startsAt: absence.startsAt, endsAt: absence.endsAt, audience: absence.audience,
    own: [account.email.toLowerCase(), ...(await listIdentities(db, account.id)).map((identity) => identity.email.toLowerCase())],
    automated: automatedSenderReason(message), blocked: await isBlockedSender(db, account.id, email),
    answeredByRule: planned.some((action) => action.type === "reply" || (action.type === "send_lead_email" && action.params.to?.toLowerCase() === email)),
    known: async () => {
      const domain = senderDomain(email);
      return (await findWrittenTo(readOnly(engine.providerFor(account)), email, domain && !isPublicMailDomain(domain) ? domain : null)) !== null;
    },
  };
  const skip = (reason: string) => noteAbsenceSkip(db, { accountId: account.id, absenceId: absence.id, messageId: message.id, email, subject: message.subject, reason });
  if (!(await absenceStillAllowed(db, account.id, absence.id))) return skip("The person who set it up may no longer send from this mailbox");
  let reason: string | null;
  try {
    reason = await vacationSkip(message, facts);
  } catch (error) {
    console.error("[vacation]", error instanceof Error ? error.message : error);
    reason = "It could not be checked whether you know this person";
  }
  if (reason) return skip(reason);
  const claim = await claimAbsenceReply(db, { accountId: account.id, absence, email, messageId: message.id, subject: message.subject });
  if (claim === "already") return skip("They already had your vacation reply");
  if (claim === "cap") return skip(`The daily limit of ${absence.dailyCap} replies was reached`);
});
