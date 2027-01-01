import { CLEANUP_STARTING_POINTS } from "@app/core";
import { activeCleanupRun, getCleanupBreakdown, getCleanupPreset, getCleanupScan, getDb, listCleanupPresets } from "@app/db";
import { HelpLink } from "@/components/help/HelpLink";
import { CleanupNav } from "@/components/cleanup/CleanupNav";
import { CleanupWorkspace } from "@/components/cleanup/CleanupWorkspace";
import { labelNames } from "@/components/cleanup/data";
import { toWire, type Starter } from "@/components/cleanup/types";
import { Alert, PageHeader, Stack } from "@/components/ui";
import { currentAccount } from "@/lib/account";

export const dynamic = "force-dynamic";
export const metadata = { title: "New cleanup · Inbox app" };

type Query = { scan?: string | string[]; preset?: string | string[]; start?: string | string[] };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Choose, preview, run. The address says what to begin with:
 * `?scan=` a preview made before, `?preset=` a saved cleanup, `?start=` a suggestion.
 */
export default async function NewCleanupPage({ searchParams }: { searchParams: Promise<Query> }) {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const query = await searchParams;
  const [scanId, askedPreset, startId] = [one(query.scan), one(query.preset), one(query.start)];
  const scan = scanId ? await getCleanupScan(db, account.id, scanId) : null;
  const presetId = scan ? scan.presetId : askedPreset;
  const [presets, busy, labels, preset, breakdown] = await Promise.all([
    listCleanupPresets(db, account.id), activeCleanupRun(db, account.id), labelNames(account), presetId ? getCleanupPreset(db, account.id, presetId) : null,
    scan?.status === "done" ? getCleanupBreakdown(db, account.id, scan.id) : null,
  ]);
  const start = CLEANUP_STARTING_POINTS.find((item) => item.id === startId) ?? CLEANUP_STARTING_POINTS[0]!;
  const starters: Starter[] = [
    ...CLEANUP_STARTING_POINTS.map((item) => ({ ...item, saved: false })),
    ...presets.map((item) => ({ id: item.id, name: item.name, criteria: item.criteria, action: item.action, saved: true })),
  ];
  const missing = scanId && !scan ? "That preview is no longer here" : askedPreset && !preset ? "That saved cleanup was not found" : null;

  return (
    <>
      <PageHeader eyebrow="Bulk archive" title={preset ? preset.name : "New cleanup"} description="Choose what to look for, see exactly what it covers, then decide." actions={<HelpLink article="clean-up-old-mail" />} />
      <CleanupNav current="/cleanup/new" />
      <Stack gap={5}>
        {missing && <Alert tone="warn" title={missing}>Start again below.</Alert>}
        <CleanupWorkspace
          key={scan?.id ?? preset?.id ?? start.id}
          starters={starters}
          labels={labels}
          initialCriteria={scan?.criteria ?? preset?.criteria ?? start.criteria}
          initialAction={scan?.action ?? preset?.action ?? start.action}
          initialPresetId={preset?.id ?? null}
          initialScan={scan ? toWire(scan) : null}
          initialBreakdown={breakdown ? toWire(breakdown) : null}
          busyRunId={busy?.id ?? null}
        />
      </Stack>
    </>
  );
}
