import type { Message } from "@app/core";

/** The text of a forwarded email. */
export const forwardSubject = (subject: string) => (/^fwd?:/i.test(subject) ? subject : `Fwd: ${subject}`);

/** A note, a summary of the original's headers, and the original's text. */
export function forwardBody(note: string, original: Pick<Message, "from" | "receivedAt" | "subject" | "to" | "bodyText">): string {
  const from = original.from.name ? `${original.from.name} <${original.from.email}>` : original.from.email;
  const head = ["---------- Forwarded message ----------", `From: ${from}`, `Date: ${original.receivedAt.toUTCString()}`, `Subject: ${original.subject}`, `To: ${original.to.join(", ")}`];
  return `${note.trim()}\n\n${head.join("\n")}\n\n${original.bodyText}`;
}
