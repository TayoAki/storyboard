import { myPreferences } from "@/components/mail/server";
import { SetupNav } from "@/components/mail/MailNav";
import { PageHeader } from "@/components/ui";
import { VoiceForm } from "@/components/voice/VoiceForm";
import { currentAccount } from "@/lib/account";
import { voiceReady } from "@/lib/voice/model";

export const dynamic = "force-dynamic";
export const metadata = { title: "Voice · Inbox app" };

export default async function VoicePage() {
  const account = await currentAccount();
  if (!account) return null;
  const { voiceOn, voiceEngine, voiceAloud, voiceWords } = await myPreferences();
  return (
    <>
      <PageHeader eyebrow="Mail" title="Voice" description="Say what should happen to an email, talk instead of typing, or have your inbox read to you." />
      <SetupNav />
      <VoiceForm start={{ voiceOn, voiceEngine, voiceAloud, voiceWords }} ai={voiceReady()} />
    </>
  );
}
