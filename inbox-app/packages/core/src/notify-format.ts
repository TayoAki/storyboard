/**
 * Writing a notification for Slack and Telegram. Sender, subject and reason
 * come from email (or from a model that read it), so they are hostile: they
 * must not be able to add a link, a mention, formatting or a fake line.
 *
 * - Slack: they only ever go into `plain_text` blocks, which have no markup.
 * - Telegram: they are HTML-escaped inside <code>, where Telegram detects no
 *   links, mentions, hashtags or commands.
 * - Both: control, direction-changing and invisible characters are removed.
 */
export type NotifyItem = {
  /** The app's own words: "New email", "Waiting for your approval: send a reply". */
  title: string;
  from?: string | null;
  subject?: string | null;
  why?: string | null;
};

/** An email or draft that approving would send, shown word for word. */
export type Outgoing = { to: string; subject: string; body: string };

/** Control characters, bidirectional overrides, zero-width and other invisible characters, line separators. */
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202f\u205f-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffc]|\udb40[\udc00-\udfff]/g;
const BREAKS = /[\t\n\r\u0085\u2028\u2029]+/g;

/** Untrusted text as one short line without invisible characters. */
export function notifyText(text: string | null | undefined, max = 150): string {
  const clean = (text ?? "").replace(BREAKS, " ").replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  const letters = [...clean];
  return letters.length > max ? `${letters.slice(0, max - 1).join("").trimEnd()}…` : clean;
}

/** True when text holds characters the reader would not see, so what is shown would differ from what is sent. */
export const hasHiddenCharacters = (text: string) => new RegExp(HIDDEN.source).test(text.replace(/\r\n/g, "\n").replace(/\ufe0f/g, "")); // U+FE0F only picks an emoji's colours

/** Stops an app from turning part of plain text into a link or a mention, without changing how it reads. */
export const defuseLinks = (text: string) => text.replace(/:\/\//g, ":\u2060//").replace(/\.(?=[\p{L}\p{N}])/gu, ".\u2060").replace(/([@#])(?=\S)/g, "$1\u2060");

export const escapeTelegram = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const escapeSlack = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Most items listed in one bundled message; the rest are counted. */
export const BUNDLE_LINES = 12;
/** Telegram refuses more than 4,096 characters. Kept lower to leave room for the app's own words. */
export const TELEGRAM_MAX = 3900;

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
export const bundleHeading = (count: number) => `${plural(count, "notification")} from your inbox`;

export type TelegramMessage = {
  text: string;
  parse_mode: "HTML";
  link_preview_options: { is_disabled: true };
  reply_markup?: { inline_keyboard: { text: string; callback_data?: string; url?: string }[][] };
};

export type TelegramInput = {
  items: NotifyItem[];
  /** The page to open, when the app has a public address. */
  link?: { label: string; url: string } | null;
  outgoing?: Outgoing | null;
  buttons?: { approve?: string; reject?: string } | null;
  /** The app's own closing line, for example how it was decided. */
  note?: string | null;
};

/** Longest texts per item. Shorter in a bundle, so that twelve items fit in one Telegram message. */
const limits = (many: boolean) => (many ? { subject: 90, from: 60, why: 80 } : { subject: 150, from: 150, why: 200 });

const telegramItem = (item: NotifyItem, max: ReturnType<typeof limits>) => {
  const lines = [`<b>${escapeTelegram(notifyText(item.title))}</b>`];
  if (item.subject != null) lines.push(`Subject: <code>${escapeTelegram(notifyText(item.subject, max.subject) || "(no subject)")}</code>`);
  if (item.from) lines.push(`From: <code>${escapeTelegram(notifyText(item.from, max.from))}</code>`);
  if (item.why) lines.push(`Why: <code>${escapeTelegram(notifyText(item.why, max.why))}</code>`);
  return lines.join("\n");
};

export function telegramMessage(input: TelegramInput): TelegramMessage {
  const many = input.items.length > 1;
  const parts = input.items.slice(0, BUNDLE_LINES).map((item) => telegramItem(item, limits(many)));
  if (many) parts.unshift(escapeTelegram(bundleHeading(input.items.length)));
  if (input.items.length > BUNDLE_LINES) parts.push(`And ${input.items.length - BUNDLE_LINES} more.`);
  if (input.outgoing) {
    const { to, subject, body } = input.outgoing;
    parts.push(`This is what will be sent:\nTo: <code>${escapeTelegram(to)}</code>\nSubject: <code>${escapeTelegram(subject)}</code>\n<pre>${escapeTelegram(body)}</pre>`);
  }
  if (input.note) parts.push(escapeTelegram(input.note));
  const row = [
    ...(input.buttons?.approve ? [{ text: "Approve", callback_data: input.buttons.approve }] : []),
    ...(input.buttons?.reject ? [{ text: "Reject", callback_data: input.buttons.reject }] : []),
  ];
  const keyboard = [...(row.length ? [row] : []), ...(input.link ? [[{ text: input.link.label, url: input.link.url }]] : [])];
  return { text: parts.join("\n\n"), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}) };
}

/** True when recipient and text can be shown in Telegram in full, exactly as they will go out. */
export function fitsTelegram(outgoing: Outgoing): boolean {
  const all = [outgoing.to, outgoing.subject, outgoing.body];
  return all.join("").length <= TELEGRAM_MAX - 900 && !all.some(hasHiddenCharacters) && !/[\r\n]/.test(outgoing.to + outgoing.subject);
}

export type SlackPayload = { text: string; mrkdwn: false; parse: "none"; link_names: 0; unfurl_links: false; unfurl_media: false; blocks: Record<string, unknown>[] };

const slackItem = (item: NotifyItem) => {
  const line = (label: string, text: string) => `${label}: ${defuseLinks(text)}`;
  return [
    ...(item.subject != null ? [line("Subject", notifyText(item.subject) || "(no subject)")] : []),
    ...(item.from ? [line("From", notifyText(item.from))] : []),
    ...(item.why ? [line("Why", notifyText(item.why, 200))] : []),
  ].join("\n");
};

export function slackMessage(input: { items: NotifyItem[]; link?: { label: string; url: string } | null; note?: string | null }): SlackPayload {
  const many = input.items.length > 1;
  const plain = (text: string) => ({ type: "plain_text", text, emoji: false });
  const heading = many ? bundleHeading(input.items.length) : notifyText(input.items[0]?.title ?? "");
  const blocks: Record<string, unknown>[] = [{ type: "header", text: plain(heading.slice(0, 150)) }];
  for (const item of input.items.slice(0, BUNDLE_LINES)) {
    const text = [many ? notifyText(item.title) : "", slackItem(item)].filter(Boolean).join("\n");
    if (text) blocks.push({ type: "section", text: plain(text.slice(0, 2900)) });
  }
  if (input.items.length > BUNDLE_LINES) blocks.push({ type: "section", text: plain(`And ${input.items.length - BUNDLE_LINES} more.`) });
  if (input.note) blocks.push({ type: "section", text: plain(input.note) });
  // The one piece of markup, made only of the app's own address and words.
  if (input.link) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `<${input.link.url}|${escapeSlack(input.link.label)}>` }] });
  // What a phone shows in its banner. Markup is off for it, and it is escaped as well.
  const first = input.items[0];
  const banner = many ? heading : [heading, first?.subject != null ? defuseLinks(notifyText(first.subject, 80)) : ""].filter(Boolean).join(": ");
  return { text: escapeSlack(banner), mrkdwn: false, parse: "none", link_names: 0, unfurl_links: false, unfurl_media: false, blocks };
}
