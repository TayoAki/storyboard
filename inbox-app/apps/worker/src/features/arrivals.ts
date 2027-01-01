import { ARRIVAL_JOB, getAccount, ingestMessageEvent } from "@app/db";
import { registerHandler } from "../hooks";

type Arrival = { accountId: string; provider: string; eventId: string; messageId: string; payload: unknown };

/**
 * New mail in Outlook. The notice names the email by an id that changes when
 * it is moved. Reading it gives the id that lasts, and with that one the email
 * is taken in like any other, once, however it was heard of.
 */
registerHandler(ARRIVAL_JOB, async (engine, job) => {
  const arrival = job.payload as Arrival;
  const account = await getAccount(engine.db, arrival.accountId);
  if (!account || account.status !== "active") return;
  const message = await engine.providerFor(account).getMessage(arrival.messageId);
  await ingestMessageEvent(engine.db, { ...arrival, messageId: message.id });
});
