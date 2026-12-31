import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * One-time codes from an authenticator app: HOTP (RFC 4226) and TOTP
 * (RFC 6238), tested against the vectors both documents publish. Pure: the
 * caller supplies the secret and the time, and remembers which time step was
 * used last, so a code works once.
 */

export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Steps before and after the current one that are accepted, for a clock that is a little off. */
export const TOTP_WINDOW = 1;
/** RFC 4226 asks for at least 16 bytes and recommends 20. */
export const TOTP_SECRET_BYTES = 20;

export type HashName = "sha1" | "sha256" | "sha512";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(data: Uint8Array): string {
  let bits = 0;
  let held = 0;
  let out = "";
  for (const byte of data) {
    held = (held << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(held >>> (bits - 5)) & 31];
      bits -= 5;
    }
    held &= (1 << bits) - 1;
  }
  return bits > 0 ? out + ALPHABET[(held << (5 - bits)) & 31] : out;
}

/** Reads base32 with or without padding, spaces and lower case. Throws on any other character. */
export function base32Decode(text: string): Uint8Array {
  const clean = text.toUpperCase().replace(/[\s-]/g, "").replace(/=+$/, "");
  const out: number[] = [];
  let bits = 0;
  let held = 0;
  for (const char of clean) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) throw new Error("Not a base32 text");
    held = (held << 5) | value;
    bits += 5;
    if (bits >= 8) {
      out.push((held >>> (bits - 8)) & 255);
      bits -= 8;
    }
    held &= (1 << bits) - 1;
  }
  return Uint8Array.from(out);
}

/** The code for one counter value (RFC 4226). */
export function hotp(secret: Uint8Array, counter: number, options: { digits?: number; hash?: HashName } = {}): string {
  const digits = options.digits ?? TOTP_DIGITS;
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac(options.hash ?? "sha1", secret).update(message).digest();
  const offset = mac[mac.length - 1]! & 15;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** digits).padStart(digits, "0");
}

export const totpStep = (now: Date): number => Math.floor(now.getTime() / 1000 / TOTP_PERIOD_SECONDS);

export const totp = (secret: Uint8Array, now: Date, options: { digits?: number; hash?: HashName } = {}): string => hotp(secret, totpStep(now), options);

/** What a person types: spaces are ignored ("123 456"). Null when it is not six digits. */
export function cleanCode(input: string): string | null {
  const code = input.replace(/[\s-]/g, "");
  return /^[0-9]{6}$/.test(code) ? code : null;
}

/**
 * The time step a code belongs to, or null when it is wrong. Only steps after
 * `lastStep` count: a code that was used, and every earlier one, is refused.
 * All steps are compared, so the time taken does not say which one matched.
 */
export function verifyTotp(secret: Uint8Array, input: string, now: Date, lastStep: number | null = null): number | null {
  const code = cleanCode(input);
  if (!code) return null;
  const given = Buffer.from(code);
  const current = totpStep(now);
  let found: number | null = null;
  for (let step = current - TOTP_WINDOW; step <= current + TOTP_WINDOW; step++) {
    const same = timingSafeEqual(Buffer.from(hotp(secret, step)), given);
    if (same && found === null && (lastStep === null || step > lastStep)) found = step;
  }
  return found;
}

/** The address an authenticator app reads from a QR code. */
export function otpauthUri(input: { secret: Uint8Array; issuer: string; account: string }): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
  return `otpauth://totp/${label}?secret=${base32Encode(input.secret)}&issuer=${encodeURIComponent(input.issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}

/** The key in groups of four, for typing by hand. */
export const readableKey = (secret: Uint8Array): string => base32Encode(secret).replace(/(.{4})(?=.)/g, "$1 ");
