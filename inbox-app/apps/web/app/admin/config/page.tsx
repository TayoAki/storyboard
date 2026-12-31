import { checkConfig, type ConfigState } from "@app/core";
import { getDb, listWorkers } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Text } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { Alert, Badge, SimpleTable, Stack, type Tone } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings check · Admin" };
const STATE: Record<ConfigState, { label: string; tone: Tone }> = { good: { label: "Good", tone: "good" }, missing: { label: "Missing", tone: "bad" }, wrong: { label: "Looks wrong", tone: "bad" }, risky: { label: "Risky", tone: "bad" }, off: { label: "Off", tone: "neutral" } };

export default async function AdminConfigPage() {
  await requireOperator();
  const worker = (await listWorkers(getDb())).find((entry) => entry.state === "running");
  const findings = checkConfig(process.env);
  const problems = findings.filter((finding) => ["missing", "wrong", "risky"].includes(finding.state));
  const inWorker = (name: string, here: boolean) => {
    if (!worker) return "No worker running";
    const there = worker.settings[name];
    if (there === undefined) return "Not used";
    return there === here ? (there ? "Set too" : "Not set either") : <Badge tone="warn">{there ? "Set there, not here" : "Not set there"}</Badge>;
  };
  return (
    <>
      <AdminHeader title="Settings check" description="Whether each setting of this server is there and looks right. The values themselves are never shown." />
      <Stack gap={5}>
        {problems.length > 0 ? <Alert tone="warn" title="Some settings need a look">{problems.map((finding) => finding.name).join(", ")}</Alert> : <Alert tone="good" title="Everything needed is set" />}
        <SimpleTable
          caption="Settings" columns={[{ header: "Setting" }, { header: "State" }, { header: "In detail" }, { header: "In the worker" }, { header: "What depends on it" }]}
          rows={findings.map((finding) => ({ key: finding.name, cells: [<code key="n">{finding.name}</code>, <Badge key="s" tone={STATE[finding.state].tone}>{STATE[finding.state].label}</Badge>, <Text key="i">{finding.says}</Text>, inWorker(finding.name, !!process.env[finding.name]?.trim()), <Text key="w">{finding.affects}</Text>] }))}
        />
      </Stack>
    </>
  );
}
