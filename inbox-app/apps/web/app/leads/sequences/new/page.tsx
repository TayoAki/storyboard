import Link from "next/link";
import { sequenceFormData } from "@/components/leads/sequence-data";
import { SequenceForm } from "@/components/leads/SequenceForm";
import { RightsNotice } from "@/components/people/RightsNotice";
import { PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function NewSequencePage() {
  const account = await currentAccount();
  if (!account) return null;
  return (
    <>
      <PageHeader eyebrow={<Link href="/leads/sequences">Sequences</Link>} title="New sequence" description="It starts paused. Nothing happens until you switch it on and somebody is in it." />
      <Stack gap={5}>
        <RightsNotice need="send">A sequence can send, so this form is for them.</RightsNotice>
        <SequenceForm {...await sequenceFormData(account.id)} />
      </Stack>
    </>
  );
}
