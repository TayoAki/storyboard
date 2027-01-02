/**
 * Finds the code in an email that carries one to sign in or to confirm an
 * address, so that it can be copied without opening the email. Pure, and
 * careful: no answer is better than a wrong one, so an order number, an
 * amount, a date or a discount code is never taken for it.
 */

/** Words that say a code is for getting in. English, German, Spanish and French. */
const SURE = new RegExp(
  [
    String.raw`\b(?:verification|security|sign[- ]?in|log[- ]?in|sign[- ]?on|authentication|authorization|access|one[- ]?time|single[- ]use|temporary|two[- ]factor|2fa|mfa)\s+(?:pass)?(?:code|password|pin)\b`,
    String.raw`\b(?:passcode|otp)\b`,
    String.raw`(?:bestätigungs|verifizierungs|sicherheits|anmelde|einmal|zugangs)[- ]?(?:code|passwort)`,
    String.raw`código\s+(?:de\s+)?(?:verificación|seguridad|acceso|inicio de sesión|un solo uso)`,
    String.raw`code\s+(?:de\s+)?(?:vérification|sécurité|connexion|à usage unique)`,
  ].join("|"), "iu");
/** A plain "code" counts only when the email also speaks of signing in or confirming an address. */
const PLAIN = /(?:\bcode|\bcódigo)\b/iu;
const PURPOSE = /\b(?:sign(?:ing)? ?in|log(?:ging)? ?in|verify|verifying|confirm (?:your|this|the) (?:e-?mail|address|account|identity)|anmeld\w*|verifizier\w*|iniciar sesión|verifica\w*|connecter|vérifi\w*)/iu;
/** Codes that are for something else. */
const OTHER = /\b(?:promo(?:tional)?|discount|coupon|voucher|gift|referral|booking|reservation|tracking|order|area|postal|post|zip|dress|qr|bar|source|sort|country|dialling|product|reference|invite|invitation|rabatt|gutschein|descuento|réduction|postal)[- ]?(?:card )?(?:code|código)\b|\bcódigo (?:postal|de descuento|promocional)|\bcode (?:promo|postal|de réduction|review|of conduct)/giu;

/** "418207", "418 207", "4182-0731", "G-418207", "K7Q-2MX", "K7Q2MX". Letters are capitals, as such codes are written. */
const TOKEN = String.raw`(?:[A-Z]{1,3}-)?\d{3,4}[ \u00a0-]\d{3,4}|(?:[A-Z]{1,3}-)?\d{4,8}|[A-Z0-9]{3,5}-[A-Z0-9]{3,5}|(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{5,8}`;
const FREE = String.raw`(?<![\p{L}\p{N}#£$€.,/:@_+-])(?:${TOKEN})(?![\p{L}\p{N}@_/%-]|[.,:]\d| ?(?:£|€|minutes|hours|days|people))`;
/** Between the word and the code: a few words, no full sentence. */
const AFTER = new RegExp(String.raw`^[^\p{L}\p{N}]{0,12}(?:(?:[\p{L}'’-]+|\d{1,2})[^\p{L}\p{N}.!?#£$€]{1,6}){0,10}?(${FREE})`, "u");
const LINE = new RegExp(String.raw`^[\s*]*(${FREE})[\s*.]*$`, "mu");
const BEFORE = new RegExp(String.raw`(${FREE})\s+(?:is|ist|es|est)\s+(?:your|the|ihr|dein|tu|su|votre|ton)\b[^.\n]{0,40}$`, "u");

const isYear = (code: string) => /^(?:19|20)\d\d$/.test(code);
const aDigit = (code: string) => /\d/.test(code);

/** The code to copy, as it stands in the email, or null. `text` may be only the first lines. */
export function signInCode(email: { subject: string; text: string }): string | null {
  const text = `${email.subject}\n${email.text.slice(0, 4000)}`.replace(/https?:\/\/\S+/g, " ").replace(OTHER, " ");
  const sure = SURE.test(text);
  if (!sure && !(PLAIN.test(text) && PURPOSE.test(text))) return null;
  const words = new RegExp(`${SURE.source}|${PLAIN.source}`, "giu");
  for (const word of text.matchAll(words)) {
    const before = BEFORE.exec(text.slice(Math.max(0, word.index - 80), word.index + word[0].length))?.[1];
    if (before && aDigit(before)) return before;
    const after = AFTER.exec(text.slice(word.index + word[0].length, word.index + word[0].length + 160))?.[1];
    if (after && aDigit(after) && !isYear(after)) return after;
  }
  // Alone on its own line, as most of them are laid out.
  const alone = LINE.exec(email.text.slice(0, 4000))?.[1];
  return alone && aDigit(alone) && !isYear(alone) ? alone : null;
}

/** What to put on the clipboard: sign-in forms refuse the space in "418 207". */
export const bareCode = (code: string) => code.replace(/(?<=\d)[ \u00a0](?=\d)/g, "");

/** A code is of use for minutes. After this long the list stops offering it. */
export const CODE_HOURS = 24;
