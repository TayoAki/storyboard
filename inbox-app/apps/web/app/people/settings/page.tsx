import { getDb, getPeopleSettings, latestPeopleScan } from "@app/db";
import { timezoneOf } from "@/components/people/page-data";
import { PeopleSettingsForm } from "@/components/people/PeopleSettingsForm";
import { ReadMailbox } from "@/components/people/StartFilling";
import { RightsNotice } from "@/components/people/RightsNotice";
import { PageHeader, Stack } from "@/components/ui";
import { PeopleNav } from "@/components/people/PeopleNav";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";

export default async function PeopleSettingsPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const [settings, scan, tz] = await Promise.all([getPeopleSettings(db, account.id), latestPeopleScan(db, account.id), timezoneOf(account)]);
  return (
    <>
      <PageHeader title="People settings" description="How your address book is built from your mail." />
      <PeopleNav />
      <Stack gap={5}>
        <RightsNotice need="mailbox" />
        <PeopleSettingsForm settings={settings} />
        <ReadMailbox scan={scan} tz={tz} sandbox={account.provider === "sandbox"} />
      </Stack>
    </>
  );
}
