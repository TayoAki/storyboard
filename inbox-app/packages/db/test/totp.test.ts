import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, cleanCode, hotp, otpauthUri, readableKey, totp, totpStep, verifyTotp } from "../src/totp";

const ascii = (text: string) => new TextEncoder().encode(text);

describe("published vectors", () => {
  it("RFC 4226, appendix D (HOTP)", () => {
    const codes = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
    codes.forEach((code, counter) => expect(hotp(ascii("12345678901234567890"), counter)).toBe(code));
  });

  it("RFC 6238, appendix B (TOTP, eight digits, three hash functions)", () => {
    const seed = { sha1: "12345678901234567890", sha256: "12345678901234567890123456789012", sha512: "1234567890123456789012345678901234567890123456789012345678901234" };
    const rows: [number, string, string, string][] = [
      [59, "94287082", "46119246", "90693936"],
      [1111111109, "07081804", "68084774", "25091201"],
      [1111111111, "14050471", "67062674", "99943326"],
      [1234567890, "89005924", "91819424", "93441116"],
      [2000000000, "69279037", "90698825", "38618901"],
      [20000000000, "65353130", "77737706", "47863826"],
    ];
    for (const [seconds, sha1, sha256, sha512] of rows) {
      const at = new Date(seconds * 1000);
      expect(totp(ascii(seed.sha1), at, { digits: 8 }), `${seconds} sha1`).toBe(sha1);
      expect(totp(ascii(seed.sha256), at, { digits: 8, hash: "sha256" }), `${seconds} sha256`).toBe(sha256);
      expect(totp(ascii(seed.sha512), at, { digits: 8, hash: "sha512" }), `${seconds} sha512`).toBe(sha512);
    }
  });

  it("RFC 4648, section 10 (base32)", () => {
    for (const [plain, coded] of [["", ""], ["f", "MY"], ["fo", "MZXQ"], ["foo", "MZXW6"], ["foob", "MZXW6YQ"], ["fooba", "MZXW6YTB"], ["foobar", "MZXW6YTBOI"]] as const) {
      expect(base32Encode(ascii(plain))).toBe(coded);
      expect(new TextDecoder().decode(base32Decode(coded))).toBe(plain);
    }
    expect(new TextDecoder().decode(base32Decode("mzxw 6ytb-oi======"))).toBe("foobar");
    expect(() => base32Decode("MZXW0")).toThrow();
  });
});

describe("checking a code", () => {
  const secret = ascii("12345678901234567890");
  const now = new Date("2026-12-31T12:00:10Z");
  const step = totpStep(now);

  it("accepts the current code and its neighbours, and nothing further away", () => {
    for (const [offset, ok] of [[-2, false], [-1, true], [0, true], [1, true], [2, false]] as const) {
      expect(verifyTotp(secret, hotp(secret, step + offset), now), String(offset)).toBe(ok ? step + offset : null);
    }
  });

  it("refuses a code at or before the last one used", () => {
    const code = hotp(secret, step);
    expect(verifyTotp(secret, code, now, step - 1)).toBe(step);
    expect(verifyTotp(secret, code, now, step)).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step - 1), now, step)).toBeNull();
    expect(verifyTotp(secret, hotp(secret, step + 1), now, step)).toBe(step + 1);
  });

  it("reads what a person types, and only that", () => {
    expect(cleanCode(" 123 456 ")).toBe("123456");
    for (const bad of ["", "12345", "1234567", "12345a", "１２３４５６", "-1.5e10", "123456;"]) expect(cleanCode(bad), bad).toBeNull();
  });

  it("writes the address and the key an app expects", () => {
    expect(otpauthUri({ secret, issuer: "Inbox app", account: "dana@acme.test" })).toBe(
      "otpauth://totp/Inbox%20app:dana%40acme.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Inbox%20app&algorithm=SHA1&digits=6&period=30",
    );
    expect(readableKey(secret)).toBe("GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ");
  });
});
