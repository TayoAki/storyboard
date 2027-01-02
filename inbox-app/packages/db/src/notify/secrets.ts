import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Encryption for what the user pastes to connect a channel (AES-256-GCM).
 * The key comes from APP_ENCRYPTION_KEY and is never stored. Each value is
 * bound to the row it belongs to, so copying it to another row makes it
 * unreadable. Stored as "v1.<iv>.<tag>.<text>", base64url.
 */
export class EncryptionKeyMissing extends Error {
  constructor() {
    super("The server has no encryption key (APP_ENCRYPTION_KEY), so channels cannot be saved.");
    this.name = "EncryptionKeyMissing";
  }
}
export class SecretUnreadable extends Error {
  constructor() {
    super("The saved address cannot be read with the server's current encryption key.");
    this.name = "SecretUnreadable";
  }
}

type Env = Record<string, string | undefined>;

/** Exactly 32 bytes, base64 or hex. A passphrase is refused rather than stretched. */
function loadKey(env: Env): Buffer {
  const text = env.APP_ENCRYPTION_KEY?.trim() ?? "";
  const key = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, "hex") : /^[A-Za-z0-9+/_-]{43}=?$/.test(text) ? Buffer.from(text, "base64") : null;
  if (!key || key.length !== 32) throw new EncryptionKeyMissing();
  return key;
}

export function canEncrypt(env: Env = process.env): boolean {
  try {
    loadKey(env);
    return true;
  } catch {
    return false;
  }
}

/** Another key for one purpose, always the same for the same APP_ENCRYPTION_KEY. */
export const deriveKey = (purpose: string, env: Env = process.env): Buffer => Buffer.from(hkdfSync("sha256", loadKey(env), "", purpose, 32));

export function encryptSecret(value: string, owner: string, env: Env = process.env): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", loadKey(env), iv);
  cipher.setAAD(Buffer.from(owner, "utf8"));
  const text = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), text.toString("base64url")].join(".");
}

export function decryptSecret(stored: string, owner: string, env: Env = process.env): string {
  const key = loadKey(env);
  try {
    const [version, iv, tag, text] = stored.split(".");
    const tagBytes = Buffer.from(tag ?? "", "base64url");
    if (version !== "v1" || tagBytes.length !== 16) throw new Error("format");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv ?? "", "base64url"), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(owner, "utf8"));
    decipher.setAuthTag(tagBytes);
    return Buffer.concat([decipher.update(Buffer.from(text ?? "", "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretUnreadable();
  }
}

/** One-way fingerprint for random tokens. */
export const fingerprint = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
/** Constant-time check of the secret Telegram sends with every call against its stored fingerprint. */
export function verifyTelegramSecret(value: string | null | undefined, stored: string | null | undefined): boolean {
  if (!value || !stored) return false;
  const a = Buffer.from(fingerprint(value), "hex");
  const b = Buffer.from(stored, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
/** 32 random bytes: a Telegram callback secret. */
export const randomSecret = () => randomBytes(32).toString("base64url");
/** 16 random bytes: short enough for a Telegram button (64 bytes at most). */
export const randomButtonToken = () => randomBytes(16).toString("base64url");
