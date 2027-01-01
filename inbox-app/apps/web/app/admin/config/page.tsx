import { checkConfig, launchSteps, type ConfigState, type LaunchStep } from "@app/core";
import { countTestMailboxes, getDb, listWorkers } from "@app/db";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { Text } from "@/components/admin/Bits";
import { requireOperator } from "@/components/admin/server";
import { Alert, Badge, Section, SimpleTable, Stack, type Tone } from "@/components/ui";
import { noticeSecret } from "@/lib/connect/notices";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings check · Admin" };
const STATE: Record<ConfigState, { label: string; tone: Tone }> = { good: { label: "Good", tone: "good" }, missing: { label: "Missing", tone: "bad" }, wrong: { label: "Looks wrong", tone: "bad" }, risky: { label: "Risky", tone: "bad" }, off: { label: "Off", tone: "neutral" } };
const STEP: Record<LaunchStep["state"], { label: string; tone: Tone }> = { done: { label: "Done", tone: "good" }, todo: { label: "To do", tone: "warn" }, optional: { label: "Optional", tone: "neutral" }, by_hand: { label: "By hand", tone: "neutral" } };

export default async function AdminConfigPage() {
  await requireOperator();
  const [workers, testMailboxes, secret] = await Promise.all([listWorkers(getDb()), countTestMailboxes(getDb()), noticeSecret()]);
  const worker = workers.find((entry) => entry.state === "running");
  const steps = launchSteps(process.env, { testMailboxes, workerRunning: !!worker, notices: secret !== null });
  const left = steps.filter((step) => step.state === "todo").length;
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
        {problems.length > 0 ? <Alert tone="warn" title="Some settings need a look">{problems.map((finding) => finding.name).join(", ")}</Alert> : <Alert tone="good" title="No setting is wrong or half filled in" />}
        <Section title="Ready for customers?" description={left === 0 ? "Nothing here stands in the way. Go through what has to be checked by hand." : `${left} ${left === 1 ? "thing" : "things"} to do before strangers can use this service.`}>
          <SimpleTable
            caption="Ready for customers?" columns={[{ header: "What" }, { header: "State" }, { header: "In detail" }]}
            rows={steps.map((step) => ({ key: step.id, cells: [<strong key="t">{step.title}</strong>, <Badge key="s" tone={STEP[step.state].tone}>{STEP[step.state].label}</Badge>, <Text key="d">{step.says}</Text>] }))}
          />
        </Section>
        <SimpleTable
          caption="Settings" columns={[{ header: "Setting" }, { header: "State" }, { header: "In detail" }, { header: "In the worker" }, { header: "What depends on it" }]}
          rows={findings.map((finding) => ({ key: finding.name, cells: [<code key="n">{finding.name}</code>, <Badge key="s" tone={STATE[finding.state].tone}>{STATE[finding.state].label}</Badge>, <Text key="i">{finding.says}</Text>, inWorker(finding.name, !!process.env[finding.name]?.trim()), <Text key="w">{finding.affects}</Text>] }))}
        />
      </Stack>
    </>
  );
}
