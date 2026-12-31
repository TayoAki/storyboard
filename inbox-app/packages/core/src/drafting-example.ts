import type { Formality, ReplyLength, WritingProfile } from "./drafting";

/**
 * A worked example of what the profile's choices do to a reply, built without
 * a model so it can change as the user types. It is an illustration with a
 * fixed sample email, not a prediction of any real draft.
 */

export const EXAMPLE_EMAIL = {
  fromName: "Dana Reyes",
  subject: "Saturday visit",
  body: "Hi,\n\nAre you open this Saturday, and could I drop in around 10?\n\nThanks,\nDana",
};

const OPENING: Record<Formality, string> = {
  formal: "Thank you for your enquiry. We would be pleased to welcome you on Saturday at 10 o'clock.",
  neutral: "Thank you for your message. Yes, we are open on Saturday and 10 works well.",
  relaxed: "Thanks for getting in touch! Yes, we're open Saturday and 10 works great.",
};
const MORE: Record<Formality, string> = {
  formal: "Should your plans change, please reply to this message and we will gladly arrange another time.",
  neutral: "If your plans change, reply to this email and we will find another time.",
  relaxed: "If anything changes on your side, just reply here and we'll sort out another time.",
};
const DETAIL: Record<Formality, string> = {
  formal: "Please allow approximately thirty minutes for the visit. If you have particular questions, you are welcome to send them in advance so that we can prepare.",
  neutral: "The visit takes about half an hour. If you have specific questions, send them ahead and we will have answers ready.",
  relaxed: "It usually takes about half an hour. Got specific questions? Send them over beforehand and we'll have answers ready.",
};
const GREETING: Record<Formality, string> = { formal: "Dear Dana,", neutral: "Hello Dana,", relaxed: "Hi Dana," };
const SIGN_OFF: Record<Formality, string> = { formal: "Kind regards,", neutral: "Best regards,", relaxed: "Cheers," };

/** The user's greeting with the sample name in it: "Hey" becomes "Hey Dana,". */
function greet(greeting: string | null, formality: Formality): string {
  const text = greeting?.replace(/\s+/g, " ").trim();
  if (!text) return GREETING[formality];
  if (/\{\{\s*(first_name|name)\s*\}\}/.test(text)) return text.replace(/\{\{\s*first_name\s*\}\}/g, "Dana").replace(/\{\{\s*name\s*\}\}/g, "Dana Reyes");
  const bare = text.replace(/[\s,!.:;-]+$/, "");
  const end = text.slice(bare.length).trim() || ",";
  return `${bare} Dana${end}`;
}

function paragraphs(formality: Formality, length: ReplyLength): string[] {
  if (length === "short") return [OPENING[formality]];
  if (length === "medium") return [OPENING[formality], MORE[formality]];
  return [OPENING[formality], DETAIL[formality], MORE[formality]];
}

export type ExampleDraft = { text: string; sentences: number };

export function exampleDraft(profile: Pick<WritingProfile, "greeting" | "signOff" | "formality" | "length" | "yourName" | "company" | "signature">): ExampleDraft {
  const body = paragraphs(profile.formality, profile.length);
  const closing = [profile.signOff?.trim() || SIGN_OFF[profile.formality]];
  if (profile.signature?.trim()) closing.push(profile.signature.trim());
  else if (profile.yourName?.trim()) closing.push(...[profile.yourName.trim(), profile.company?.trim()].filter((line): line is string => Boolean(line)));
  const text = [greet(profile.greeting, profile.formality), ...body, closing.join("\n")].join("\n\n");
  return { text, sentences: body.join(" ").split(/[.!?](?:\s|$)/).filter(Boolean).length };
}

/** The same sample answered with no profile at all: what a draft is like before the user tells the app anything. */
export const EXAMPLE_WITHOUT_PROFILE = exampleDraft({ greeting: null, signOff: null, formality: "neutral", length: "short", yourName: null, company: null, signature: null }).text;
