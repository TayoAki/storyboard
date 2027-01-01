import { ONE_CLICK_BODY, unsubscribeEmail } from "@app/core";
import { finishUnsubscribe, getAccount, outboundRequest, UNSUBSCRIBE_JOB, unsubscribeAttempt, wayOf } from "@app/db";
import { registerHandler } from "../hooks";

/**
 * Unsubscribes after a person pressed the button (see startUnsubscribe).
 *
 * Only what the sender's own List-Unsubscribe header offers is used: one
 * fixed request to their https address (RFC 8058), through the client that
 * refuses private addresses and follows no redirect, or one short email with
 * our own text. Their page is never opened. Both may safely be repeated.
 * Whatever does not work out is left for the person, never marked done.
 */
registerHandler(UNSUBSCRIBE_JOB, async (engine, job) => {
  const { db } = engine;
  const { senderId, run } = job.payload as { senderId: string; run: string };
  const sender = await unsubscribeAttempt(db, senderId, run);
  if (!sender) return;
  const account = await getAccount(db, sender.mail_account_id);
  if (!account) return;
  const finish = (state: "done" | "needs_you", note: string) => finishUnsubscribe(db, senderId, run, state, note);
  if (account.status !== "active") return finish("needs_you", "Your mailbox is not connected, so nobody was asked.");

  const last = job.attempts >= job.max_attempts;
  let refusal = "They have only a page for it.";
  if (wayOf(sender, account.email) === "one_click") {
    // The made-up senders of a practice mailbox have no site to ask.
    if (account.provider === "sandbox") return finish("done", "Practice mailbox: this is a made-up sender, so nobody was contacted.");
    const answer = await outboundRequest({
      url: sender.unsubscribe_url!, method: "POST", body: ONE_CLICK_BODY, timeoutMs: 15_000, maxBytes: 4096,
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    if (answer.outcome === "answered" && answer.status >= 200 && answer.status < 300) return finish("done", "Their site accepted the request.");
    const again = answer.outcome === "unknown" || (answer.outcome === "not_sent" && !answer.permanent) || (answer.outcome === "answered" && (answer.status >= 500 || answer.status === 429));
    if (again && !last) throw new Error("The sender's site did not answer");
    refusal = answer.outcome === "answered" ? "Their site did not accept the request." : "Their site could not be reached.";
  }

  const email = unsubscribeEmail(sender.unsubscribe_mailto, account.email);
  if (!email) return finish("needs_you", refusal);
  try {
    await engine.providerFor(account).send(email);
  } catch (error) {
    if (!last) throw error;
    return finish("needs_you", "The email that unsubscribes could not be sent.");
  }
  await finish("done", `An email was sent to ${email.to}.`);
});
