import { getAnnouncement, getDb, listAdminLog } from "@app/db";
import { notFound } from "next/navigation";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { LogTable } from "@/components/admin/Bits";
import { AnnouncementForm } from "@/components/admin/Forms";
import { ReasonButton } from "@/components/admin/ReasonButton";
import { requireOperator } from "@/components/admin/server";
import { LINES } from "@/components/admin/text";
import { Banner, Section, Stack } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Announcement · Admin" };
const SAYS = { showing: "People see this now.", planned: "Not shown yet.", ended: "No longer shown." };

export default async function AdminAnnouncementPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOperator();
  const db = getDb();
  const { id } = await params;
  const row = await getAnnouncement(db, id);
  if (!row) notFound();
  const log = await listAdminLog(db, { kind: "announcement", target: id, limit: 50 });
  return (
    <>
      <AdminHeader
        title={row.title} description={SAYS[row.state]}
        actions={row.state === "ended" ? undefined : <ReasonButton url={`/api/admin/announcements/${id}`} method="DELETE" title="Stop showing this?" description="It stays in this list." confirm="End it now" done="Announcement ended">End it now</ReasonButton>}
      />
      <Stack gap={6}>
        <Section title="As people see it"><Banner tone={row.tone} title={row.title}><span style={LINES}>{row.body}</span></Banner></Section>
        <AnnouncementForm key={row.updated_at.getTime()} id={id} initial={{ title: row.title, body: row.body, tone: row.tone, startsAt: row.starts_at.toISOString(), endsAt: row.ends_at?.toISOString() ?? null }} />
        <Section title="History"><LogTable caption="History" entries={log} empty="Nothing." /></Section>
      </Stack>
    </>
  );
}
