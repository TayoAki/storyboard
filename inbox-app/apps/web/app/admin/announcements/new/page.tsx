import { AdminHeader } from "@/components/admin/AdminHeader";
import { AnnouncementForm } from "@/components/admin/Forms";
import { requireOperator } from "@/components/admin/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "New announcement · Admin" };

export default async function AdminNewAnnouncementPage() {
  await requireOperator();
  return (
    <>
      <AdminHeader title="New announcement" description="Everyone who is signed in sees it until they close it or it ends." />
      <AnnouncementForm />
    </>
  );
}
