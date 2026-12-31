/**
 * Who runs the service. Pure rules; the database lookup is in
 * packages/db/src/admin/operator.ts and the request side in
 * apps/web/components/admin/server.ts and proxy.ts.
 */
type Env = Record<string, string | undefined>;

/** The addresses in ADMIN_EMAILS, separated by commas, semicolons or spaces. Empty means nobody. Whole addresses only: "@example.com" or "*" names nobody. */
export function operatorEmails(env: Env = process.env): string[] {
  return (env.ADMIN_EMAILS ?? "").split(/[\s,;]+/).map((entry) => entry.trim().toLowerCase()).filter((entry) => /^[^\s@*]+@[^\s@*]+\.[^\s@*]+$/.test(entry));
}

export type SignInProof = {
  /** How this session began: "google", "dev", ... */
  method: string;
  email: string;
  /** The address the sign-in provider itself verified for this person, by this same method. Null when there is none. */
  verifiedEmail: string | null;
};

/**
 * Is this signed-in person an operator? Only an address a sign-in provider
 * verified counts. The development sign-in proves nothing, so it counts only
 * outside production, whatever ALLOW_DEV_LOGIN says. A way of signing in that
 * is not named here never counts.
 */
export function isOperator(proof: SignInProof | null | undefined, env: Env = process.env): boolean {
  if (!proof) return false;
  const listed = operatorEmails(env);
  if (listed.length === 0) return false;
  const email = proof.email.trim().toLowerCase();
  if (!listed.includes(email)) return false;
  if (proof.method === "google") return proof.verifiedEmail?.trim().toLowerCase() === email;
  if (proof.method === "dev") return env.NODE_ENV === "development" || env.NODE_ENV === "test";
  return false;
}

/** Any spelling of an address in the operator's area, pages and API. Read generously: a spelling the router would not match is only refused twice. */
export function isAdminPath(pathname: string): boolean {
  let path = pathname;
  // Decoded more than once, so "%2561dmin" is not a way in either.
  for (let round = 0; round < 3; round++) {
    try {
      const next = decodeURIComponent(path);
      if (next === path) break;
      path = next;
    } catch {
      break;
    }
  }
  const [first, second] = path.toLowerCase().split(/[/\\]+/).filter((part) => part && part !== ".");
  return first === "admin" || (first === "api" && second === "admin");
}

export const REASON_MIN = 5;
export const REASON_MAX = 500;
/** The "why" that goes in the admin log, or null when it says too little. */
export function cleanReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
  return text.length >= REASON_MIN && text.length <= REASON_MAX ? text : null;
}
