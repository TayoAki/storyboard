import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signatures as the public Standard Webhooks specification describes them:
 * HMAC-SHA256 over "<id>.<seconds>.<body>", so a receiver can check who sent
 * it, that nothing was changed, and (with the time) that it is not old.
 */
const sign = (secret: string, id: string, seconds: number, body: string) => createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${seconds}.${body}`, "utf8").digest("base64");

export function webhookHeaders(secrets: readonly string[], id: string, body: string, now = new Date()): Record<string, string> {
  const seconds = Math.floor(now.getTime() / 1000);
  return { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": String(seconds), "webhook-signature": secrets.map((secret) => `v1,${sign(secret, id, seconds, body)}`).join(" ") };
}

/** What a receiver does. Used by the tests, and as the example on the webhook page. */
export function verifyWebhook(secret: string, headers: Record<string, string | undefined>, body: string, now = new Date(), toleranceSeconds = 300): boolean {
  const { "webhook-id": id, "webhook-timestamp": time, "webhook-signature": signatures } = headers;
  if (!id || !signatures || !/^\d{1,12}$/.test(time ?? "") || Math.abs(now.getTime() / 1000 - Number(time)) > toleranceSeconds) return false;
  const expected = Buffer.from(sign(secret, id, Number(time), body));
  return signatures.split(" ").some((entry) => {
    const given = Buffer.from(entry.replace(/^v1,/, ""));
    return entry.startsWith("v1,") && given.length === expected.length && timingSafeEqual(given, expected);
  });
}
