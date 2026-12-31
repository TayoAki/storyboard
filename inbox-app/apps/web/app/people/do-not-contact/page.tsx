import { getDb, listDoNotContact } from "@app/db";
import { AddDoNotContact, DoNotContactTable } from "@/components/people/DoNotContact";
import { one, type Params } from "@/components/people/filter";
import { pageOf, timezoneOf } from "@/components/people/page-data";
import { PeopleNav } from "@/components/people/PeopleNav";
import { RightsNotice } from "@/components/people/RightsNotice";
import { PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
const SOURCES = ["user", "import", "bounce", "unsubscribe"];

/** Nobody on this list gets an email from a sequence. Checked again in the moment each one is sent. */
export default async function DoNotContactPage({ searchParams }: { searchParams: Promise<Params> }) {
  const account = await currentAccount();
  if (!account) return null;
  const params = await searchParams;
  const q = one(params.q)?.slice(0, 200) ?? "";
  const source = SOURCES.find((entry) => entry === one(params.source)) ?? "";
  const page = pageOf(params);
  const [{ entries, total }, tz] = await Promise.all([listDoNotContact(getDb(), account.id, { q, source: source || undefined, page }), timezoneOf(account)]);
  return (
    <>
      <PageHeader title="Do not contact" description="No sequence writes to anybody on this list. It is checked again in the moment each email would go out. It does not stop you from writing yourself, and it does not stop the first email of a lead rule." />
      <PeopleNav />
      <Stack gap={5}>
        <RightsNotice need="send">You can add to this list, but not take anybody off it.</RightsNotice>
        <AddDoNotContact />
        <DoNotContactTable key={q + source + page} entries={entries} total={total} page={page} q={q} source={source} tz={tz} />
      </Stack>
    </>
  );
}
