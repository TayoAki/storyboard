import { afterEach, describe, expect, it } from "vitest";
import {
  callSlack, callTelegram, canEncrypt, decryptSecret, encryptSecret, EncryptionKeyMissing, NotifyAddressRefused, SecretUnreadable, setNotifyFetch, verifyTelegramSecret, fingerprint,
} from "../src";

const HOOK = ["https://hooks.slack.com/services", "T00000000", "B00000000", "abcdefghijklmnopqrstuvwx"].join("/");
const TOKEN = ["123456789", "AAFabcdefghijklmnopqrstuvwxyz0123456"].join(":");
afterEach(() => setNotifyFetch(null));

const calls: { url: string; init: RequestInit }[] = [];
/** A stand-in for the network. No real Slack or Telegram account was used anywhere in these tests. */
function answer(make: () => Response | Promise<Response>) {
  calls.length = 0;
  setNotifyFetch(async (url, init) => {
    calls.push({ url, init });
    return make();
  });
}

describe("the notification client", () => {
  it("never calls anything but the two services", async () => {
    answer(() => new Response("ok"));
    for (const url of ["https://evil.test/services/T1/B1/x", "https://hooks.slack.com@evil.test/services/a", "http://hooks.slack.com/services/a", "https://hooks.slack.com.evil.test/a", "https://127.0.0.1/a", "https://[::1]/a", "https://hooks.slack.com:444/a", "https://api.telegram.org/bot1/getMe", "file:///etc/passwd"]) {
      await expect(callSlack(url, {}), url).rejects.toThrow(NotifyAddressRefused);
    }
    expect(() => callTelegram("1:x/../../evil", "getMe")).toThrow(NotifyAddressRefused);
    expect(() => callTelegram(`${TOKEN}@evil.test`, "getMe")).toThrow(NotifyAddressRefused);
    expect(() => callTelegram(TOKEN, "getMe/../x" as any)).toThrow(NotifyAddressRefused);
    expect(calls).toHaveLength(0);
  });

  it("does not follow a redirect", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      answer(() => new Response(null, { status, headers: { location: "https://evil.test/" } }));
      expect(await callSlack(HOOK, {})).toMatchObject({ outcome: "refused", temporary: false });
      expect(calls).toHaveLength(1);
      expect(calls[0]!.init.redirect).toBe("manual");
    }
  });

  it("tells a clear no from an unclear end", async () => {
    answer(() => new Response("ok"));
    expect(await callSlack(HOOK, { text: "x" })).toEqual({ outcome: "ok", data: null });
    answer(() => new Response("no_service", { status: 404 }));
    expect(await callSlack(HOOK, {})).toEqual({ outcome: "refused", temporary: false, retryAfter: undefined, error: "Slack refused it (no_service)." });
    answer(() => new Response("slow down", { status: 429, headers: { "retry-after": "7" } }));
    expect(await callSlack(HOOK, {})).toMatchObject({ outcome: "refused", temporary: true, retryAfter: 7 });
    answer(() => new Response("", { status: 503 }));
    expect(await callSlack(HOOK, {})).toMatchObject({ outcome: "refused", temporary: true });
    // These may come after the message was posted, so they must not count as "not sent".
    answer(() => new Response("", { status: 502 }));
    expect(await callSlack(HOOK, {})).toMatchObject({ outcome: "unknown" });
    answer(() => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); });
    expect(await callSlack(HOOK, {})).toMatchObject({ outcome: "unknown" });
    answer(() => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }); });
    expect(await callSlack(HOOK, {})).toMatchObject({ outcome: "refused", temporary: true });
  });

  it("reads Telegram's answers and never repeats the token in an error", async () => {
    answer(() => Response.json({ ok: true, result: { message_id: 5 } }));
    expect(await callTelegram(TOKEN, "sendMessage", { text: "x" })).toEqual({ outcome: "ok", data: { message_id: 5 } });
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    answer(() => Response.json({ ok: false, description: "Forbidden: bot was blocked by the user" }, { status: 403 }));
    expect(await callTelegram(TOKEN, "sendMessage")).toMatchObject({ outcome: "refused", temporary: false, error: "Telegram refused it (Forbidden: bot was blocked by the user)." });
    answer(() => Response.json({ ok: false, description: "Too Many Requests", parameters: { retry_after: 12 } }, { status: 429 }));
    expect(await callTelegram(TOKEN, "sendMessage")).toMatchObject({ outcome: "refused", temporary: true, retryAfter: 12 });
    answer(() => { throw new TypeError(`Failed to fetch https://api.telegram.org/bot${TOKEN}/sendMessage`); });
    expect(JSON.stringify(await callTelegram(TOKEN, "sendMessage"))).not.toContain(TOKEN);
  });
});

describe("stored secrets", () => {
  const env = { APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") };
  it("need a real 32-byte key", () => {
    for (const key of [undefined, "", "password", "a".repeat(32), Buffer.alloc(16).toString("base64"), Buffer.alloc(33).toString("base64")]) {
      expect(canEncrypt({ APP_ENCRYPTION_KEY: key }), String(key)).toBe(false);
      expect(() => encryptSecret("x", "ch_1", { APP_ENCRYPTION_KEY: key })).toThrow(EncryptionKeyMissing);
    }
    expect(canEncrypt({ APP_ENCRYPTION_KEY: "ab".repeat(32) })).toBe(true);
  });
  it("come back only with the same key and the same row, unaltered", () => {
    const stored = encryptSecret(HOOK, "ch_1", env);
    expect(stored).not.toContain("slack");
    expect(encryptSecret(HOOK, "ch_1", env)).not.toBe(stored);
    expect(decryptSecret(stored, "ch_1", env)).toBe(HOOK);
    expect(() => decryptSecret(stored, "ch_2", env)).toThrow(SecretUnreadable);
    expect(() => decryptSecret(stored, "ch_1", { APP_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString("base64") })).toThrow(SecretUnreadable);
    const parts = stored.split(".");
    expect(() => decryptSecret([parts[0], parts[1], parts[2]!.slice(0, 6), parts[3]].join("."), "ch_1", env)).toThrow(SecretUnreadable);
    expect(() => decryptSecret([parts[0], parts[1], parts[2], `A${parts[3]!.slice(1)}B`].join("."), "ch_1", env)).toThrow(SecretUnreadable);
  });
  it("the callback secret is compared with its fingerprint", () => {
    expect(verifyTelegramSecret("s3cret", fingerprint("s3cret"))).toBe(true);
    for (const value of [null, undefined, "", "s3cre", "S3cret"]) expect(verifyTelegramSecret(value, fingerprint("s3cret"))).toBe(false);
    expect(verifyTelegramSecret("s3cret", null)).toBe(false);
  });
});
