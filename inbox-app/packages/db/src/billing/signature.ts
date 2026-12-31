import { createHmac, timingSafeEqual } from "node:crypto";

/** How far the time in a signature may be from this server's clock, either way. Stripe's own libraries use the same five minutes. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Whether the raw body of a request was signed by Stripe with this secret
 * (docs.stripe.com/webhooks). The header holds `t=` and one or more `v1=`
 * entries, more than one while a secret is being replaced; other entries,
 * such as the unsigned debugging ones, are ignored. The body must be the bytes
 * that arrived: parsing and writing it again changes it.
 */
export function verifyStripeSignature(input: { rawBody: string; header: string | null; secret: string; now?: Date }): boolean {
  if (!input.header || input.header.length > 4000 || !input.secret) return false;
  let time: string | null = null;
  const signatures: string[] = [];
  for (const part of input.header.split(",")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (name === "t") {
      if (time !== null) return false; // two times: which one was signed is anybody's guess
      time = value;
    } else if (name === "v1") signatures.push(value);
  }
  if (!time || !/^\d{1,12}$/.test(time) || !signatures.length) return false;
  if (Math.abs((input.now ?? new Date()).getTime() / 1000 - Number(time)) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", input.secret).update(`${time}.${input.rawBody}`, "utf8").digest();
  let ok = false;
  for (const signature of signatures) {
    if (!/^[0-9a-f]{64}$/i.test(signature)) continue;
    if (timingSafeEqual(Buffer.from(signature, "hex"), expected)) ok = true;
  }
  return ok;
}
