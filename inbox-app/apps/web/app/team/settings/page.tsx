import { getDb, getTeamSettings } from "@app/db";
import { SettingsForm } from "@/components/team/Forms";
import { TeamHeader } from "@/components/team/TeamHeader";
import { Alert, LinkButton, Stack } from "@/components/ui";
import { teamPage } from "@/lib/team";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team settings · Inbox app" };

export default async function TeamSettingsPage() {
  const page = await teamPage();
  if (!page) return null;
  const settings = await getTeamSettings(getDb(), page.account.id);
  const manage = page.can("team");
  return (
    <>
      <TeamHeader eyebrow="Team" title="Team settings" description="For this mailbox only." actions={<LinkButton href="/team/roles">What each role may do</LinkButton>} />
      <Stack gap={4}>
        {!manage && <Alert title="You can look, not change">The owner and admins decide these.</Alert>}
        <SettingsForm name={settings.name} policy={settings.policy} readOnly={!manage} />
      </Stack>
    </>
  );
}
