import { AdminHeader } from "@/components/admin/AdminHeader";
import { IncidentForm } from "@/components/admin/Forms";
import { requireOperator } from "@/components/admin/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Open an incident · Admin" };

export default async function AdminNewIncidentPage() {
  await requireOperator();
  return (
    <>
      <AdminHeader title="Open an incident" description="For yourselves. To tell customers, make an announcement as well." />
      <IncidentForm />
    </>
  );
}
