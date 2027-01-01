/**
 * The mail services a real mailbox can be at, by what `mail_accounts.provider`
 * says. All go through Composio. "composio" on its own is Gmail: it was the
 * first, and the name is stored with every mailbox connected since.
 */
export const MAIL_SERVICES = {
  composio: { name: "Gmail", company: "Google", toolkit: "gmail" },
  composio_outlook: { name: "Outlook", company: "Microsoft", toolkit: "outlook" },
} as const;
export type MailServiceProvider = keyof typeof MAIL_SERVICES;
export type MailToolkit = (typeof MAIL_SERVICES)[MailServiceProvider]["toolkit"];

/** The service behind a mailbox, or null for the built-in test mailbox. */
export const mailService = (provider: string): (typeof MAIL_SERVICES)[MailServiceProvider] | null => (Object.hasOwn(MAIL_SERVICES, provider) ? MAIL_SERVICES[provider as MailServiceProvider] : null);
/** True for a real mailbox, connected through Composio. */
export const isConnectedMailbox = (provider: string): provider is MailServiceProvider => mailService(provider) !== null;
/** What to store for a toolkit's mailbox. Null for a toolkit that is not a mail service here. */
export const providerForToolkit = (toolkit: string | null): MailServiceProvider | null =>
  (Object.keys(MAIL_SERVICES) as MailServiceProvider[]).find((provider) => MAIL_SERVICES[provider].toolkit === toolkit) ?? null;
