import { getDb, listFlags } from "@app/db";
import Link from "next/link";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Ago, Text } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { count } from "@/components/admin/text";
import { Badge, SimpleTable } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Flags · Admin" };

export default async function AdminFlagsPage() {
  await requireOperator();
  const flags = await listFlags(getDb());
  return (
    <>
      <AdminHeader title="Flags" description="Parts of the app that can be switched on for some mailboxes and off again. New ones are added in packages/core/src/flags.ts." />
      <SimpleTable
        caption="Flags" columns={[{ header: "Flag" }, { header: "State" }, { header: "On for", align: "right" }, { header: "Changed" }]}
        rows={flags.map((flag) => ({
          key: flag.key,
          cells: [
            <Text key="f"><Link href={`/admin/flags/${flag.key}`}>{flag.label}</Link> <span className="ui-muted">{flag.description}</span></Text>,
            <Badge key="s" tone={flag.enabled ? "good" : "neutral"}>{flag.enabled ? (flag.rollout === 100 ? "On" : `On for ${flag.rollout}%`) : "Off"}</Badge>,
            `${count(flag.on)} of ${count(flag.mailboxes)} mailboxes`, flag.updatedAt ? <Ago key="c" value={flag.updatedAt} /> : "Never",
          ],
        }))}
      />
    </>
  );
}
