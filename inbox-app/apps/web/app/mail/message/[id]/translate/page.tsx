import { getAccountSettings, getDb, getMailPreferences, listTranslations, tokensUsedToday, TRANSLATE_LANGUAGES } from "@app/db";
import { notFound } from "next/navigation";
import { BodyText } from "@/components/mail/MessageBody";
import { readMessage } from "@/components/mail/readMessage";
import { decodeId } from "@/components/mail/server";
import { TranslatePanel } from "@/components/mail/TranslatePanel";
import { messageHref } from "@/components/mail/types";
import { Card, LinkButton, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "Translate a message · Inbox app" };

/** An email beside its translation. Made only when asked, by the worker, within the day's AI budget. */
export default async function TranslatePage({ params }: { params: Promise<{ id: string }> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const message = await readMessage(account, decodeId((await params).id));
  if (!message) notFound();
  const [known, preferences, settings] = await Promise.all([listTranslations(db, account.id, message.id), getMailPreferences(db, account.id), getAccountSettings(db, account.id)]);
  const used = await tokensUsedToday(db, account.id, settings.timezone);
  const left = settings.dailyTokenBudget === null ? null : Math.max(0, settings.dailyTokenBudget - used);
  return (
    <>
      <PageHeader eyebrow="Translate" title={message.subject || "(no subject)"} actions={<LinkButton icon="arrow-left" href={messageHref(message.id)}>Back to the message</LinkButton>} />
      <Stack gap={5}>
        <TranslatePanel
          messageId={message.id} languages={[...TRANSLATE_LANGUAGES]} preferred={preferences.translateTo}
          initial={known.map(({ id, language, status, detected, text, cut, error }) => ({ id, language, status, detected, text, cut, error }))}
          budget={left === null || left > 0 ? `The email’s text is sent to the AI model only when you press “Translate”.${left === null ? "" : ` ${left.toLocaleString("en")} AI tokens are left today.`}` : "Today’s AI budget is used up. It starts again at midnight; the limit is in Settings."}
        />
        <Card title="Original"><BodyText text={message.bodyText || "(no text)"} /></Card>
      </Stack>
    </>
  );
}
