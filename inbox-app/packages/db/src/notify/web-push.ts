import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import { parsePublicUrl, type PushSubscriptionInfo } from "@app/core";
import { callPush, type NotifyResult } from "./client";
import { deriveKey } from "./secrets";

/**
 * Web Push: how a browser is told something while the app is closed. The
 * message is encrypted for that one browser (RFC 8291), so the browser maker's
 * server that carries it cannot read it, and signed by this app (RFC 8292).
 * The signing key is derived from APP_ENCRYPTION_KEY: there is no other key to set up.
 */
type Env = Record<string, string | undefined>;
const CURVE = "prime256v1";
const hkdf = (key: Buffer, salt: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync("sha256", key, salt, info, length));

function signer(env: Env) {
  const ecdh = createECDH(CURVE);
  const secret = deriveKey("web-push-signing", env);
  ecdh.setPrivateKey(secret);
  return { secret, publicKey: ecdh.getPublicKey() };
}
/** What a browser needs to know to accept messages from this app and no other. */
export const pushPublicKey = (env: Env = process.env): string => signer(env).publicKey.toString("base64url");

/** Encrypts `text` for one browser. `fixed` is for the published test vector only. */
export function encryptPush(device: PushSubscriptionInfo, text: string, fixed?: { salt: Buffer; privateKey: Buffer }): Buffer {
  const theirs = Buffer.from(device.p256dh, "base64url");
  const ours = createECDH(CURVE);
  if (fixed) ours.setPrivateKey(fixed.privateKey);
  else ours.generateKeys();
  const mine = ours.getPublicKey();
  const salt = fixed?.salt ?? randomBytes(16);
  const shared = hkdf(ours.computeSecret(theirs), Buffer.from(device.auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, mine]), 32);
  const cipher = createCipheriv("aes-128-gcm", hkdf(shared, salt, "Content-Encoding: aes128gcm\0", 16), hkdf(shared, salt, "Content-Encoding: nonce\0", 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  // The byte 2 marks the last (here: only) record.
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, cipher.update(text, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()]);
}

/** The signed note that says who sends this, for one push service, good for twelve hours. */
export function pushAuthorization(endpoint: string, env: Env = process.env, now = Date.now()): string {
  const { secret, publicKey } = signer(env);
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const app = parsePublicUrl(env.APP_URL);
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, ...(app?.https ? { sub: app.origin } : {}) };
  const text = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: secret.toString("base64url"), x: publicKey.subarray(1, 33).toString("base64url"), y: publicKey.subarray(33).toString("base64url") } });
  return `vapid t=${text}.${sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}, k=${publicKey.toString("base64url")}`;
}

/** One message to one browser. It waits up to a day for a device that is off. */
export const sendPush = (device: PushSubscriptionInfo, payload: unknown): Promise<NotifyResult> =>
  callPush(device.endpoint, encryptPush(device, JSON.stringify(payload)), { "content-type": "application/octet-stream", "content-encoding": "aes128gcm", ttl: "86400", urgency: "high", authorization: pushAuthorization(device.endpoint) });
