import { getDb, listAnnouncements } from "@app/db";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { At } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { TONE_LABEL } from "@/components/admin/text";
import { Badge, EmptyState, LinkButton, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Announcements · Admin" };
const STATE = { showing: { label: "Showing", tone: "good" }, planned: { label: "Planned", tone: "info" }, ended: { label: "Ended", tone: "neutral" } } as const;

export default async function AdminAnnouncementsPage() {
  await requireOperator();
  const rows = await listAnnouncements(getDb());
  const add = <LinkButton variant="primary" href="/admin/announcements/new">New announcement</LinkButton>;
  return (
    <>
      <AdminHeader title="Announcements" description="Short messages at the top of every screen, for everyone who is signed in." actions={add} />
      {rows.length === 0 ? <EmptyState icon="bell" title="No announcements yet" description="Use one to tell people about planned work or a problem you know of." /> : (
        <SimpleTable
          caption="Announcements" columns={[{ header: "Title" }, { header: "State" }, { header: "Looks like" }, { header: "From" }, { header: "Until" }]}
          rows={rows.map((row) => ({ key: row.id, cells: [<Link key="t" href={`/admin/announcements/${row.id}`}>{row.title}</Link>, <Badge key="s" tone={STATE[row.state].tone}>{STATE[row.state].label}</Badge>, TONE_LABEL[row.tone], <At key="a" value={row.starts_at} />, row.ends_at ? <At key="b" value={row.ends_at} /> : "You end it"] }))}
        />
      )}
    </>
  );
}
