import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyComposioWebhook } from "@app/mail";

const secret = "whsec_test";
const now = 1_800_000_000_000;
const sign = (id: string, timestamp: string, body: string) => `v1,${createHmac("sha256", secret).update(`${id}.${timestamp}.${body}`).digest("base64")}`;

describe("Composio webhook verification", () => {
  const id = "msg_1";
  const timestamp = String(now / 1000);
  const rawBody = '{"type":"composio.trigger.message"}';

  it("accepts a correctly signed, fresh delivery", () => {
    expect(verifyComposioWebhook({ secret, id, timestamp, signature: sign(id, timestamp, rawBody), rawBody, now })).toBe(true);
  });
  it("rejects a tampered body, a wrong secret, a stale delivery and missing headers", () => {
    const signature = sign(id, timestamp, rawBody);
    expect(verifyComposioWebhook({ secret, id, timestamp, signature, rawBody: rawBody + " ", now })).toBe(false);
    expect(verifyComposioWebhook({ secret: "other", id, timestamp, signature, rawBody, now })).toBe(false);
    expect(verifyComposioWebhook({ secret, id, timestamp, signature, rawBody, now: now + 10 * 60 * 1000 })).toBe(false);
    expect(verifyComposioWebhook({ secret, id: null, timestamp, signature, rawBody, now })).toBe(false);
  });
});
