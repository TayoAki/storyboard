"use client";

import { CLEANUP_RUN_CAP, describeCleanupAction, describeCleanupCriteria, type CleanupSchedule } from "@app/core";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Badge, Button, Card, DateTime, EmptyState, Field, Grow, LinkButton, Row, Select, Stack, useApi, useConfirm, useToast } from "@/components/ui";
import type { PresetView } from "./types";
import { WholeNumber } from "./WholeNumber";
import { count } from "./words";

const SCHEDULE_WORDS: Record<CleanupSchedule, string> = { off: "Only when I run it", weekly: "Every week (Mondays)", monthly: "Every month (on the 1st)" };

/** One saved cleanup: what it does, its schedule, and why it is on hold if it is. `detail` is for its own page. */
export function SavedCleanup({ preset, detail }: { preset: PresetView; detail?: boolean }) {
  const api = useApi();
  const confirm = useConfirm();
  const toast = useToast();
  const router = useRouter();
  const [cap, setCap] = useState(preset.scheduleCap);
  const patch = async (body: Record<string, unknown>, done: string) => {
    const result = await api.run(`/api/cleanup/presets/${preset.id}`, { method: "PATCH", body });
    if (result.ok) toast.success(done);
    else toast.error("That did not work", result.error);
  };

  async function setSchedule(schedule: CleanupSchedule) {
    if (schedule === preset.schedule) return;
    if (schedule !== "off" && preset.schedule === "off") {
      const ok = await confirm({
        title: `Run “${preset.name}” ${schedule === "weekly" ? "every week" : "every month"}?`,
        message: `It will ${describeCleanupAction(preset.action).toLowerCase()} matching conversations on its own, at most ${count(cap)} per run. Each run appears in the history and can be undone. If a run would touch far more mail than the one before, it is held and nothing changes until you have looked.`,
        confirmLabel: "Turn on",
      });
      if (!ok) return;
    }
    await patch({ schedule }, schedule === "off" ? "Schedule turned off" : "Schedule saved");
  }

  return (
    <Card tone={preset.pausedAt ? "warn" : undefined}>
      <Stack gap={3}>
        <Row align="start" gap={3}>
          <Grow style={{ flexBasis: 260 }}>
            <strong>{preset.name}</strong> <Badge>{describeCleanupAction(preset.action)}</Badge>
            <div className="ui-muted">{describeCleanupCriteria(preset.criteria)}</div>
          </Grow>
          <Row gap={2}>
            <LinkButton size="sm" href={`/cleanup/new?preset=${preset.id}`} icon="eye">Preview</LinkButton>
            {!detail && <LinkButton size="sm" href={`/cleanup/saved/${preset.id}`} icon="edit">Edit</LinkButton>}
            <Button
              size="sm"
              icon="trash"
              variant="danger"
              onClick={async () => {
                if (!(await confirm({ title: `Delete the saved cleanup “${preset.name}”?`, message: "Its schedule stops. Runs it already made stay in the history and can still be undone. No mail is affected.", confirmLabel: "Delete", danger: true }))) return;
                const result = await api.run(`/api/cleanup/presets/${preset.id}`, { method: "DELETE", refresh: !detail });
                if (!result.ok) return toast.error("Could not delete it", result.error);
                toast.success("Deleted");
                if (detail) router.push("/cleanup/saved");
              }}
            >
              Delete
            </Button>
          </Row>
        </Row>

        {preset.pausedAt && (
          <Alert
            tone="warn"
            title="On hold: the last scheduled run was not made"
            actions={<Button size="sm" loading={api.busy} onClick={() => patch({ resume: true }, "Back on schedule")}>Resume the schedule</Button>}
          >
            {preset.pausedReason} Preview it to see what it covers now. If the criteria are wrong, edit them first. If the size is right, resume: the next run goes ahead as planned.
          </Alert>
        )}

        <Row gap={3} align="end">
          <div style={{ flex: "1 1 220px", maxWidth: 300 }}>
            <Field label="Runs on its own">
              <Select value={preset.schedule} disabled={api.busy} onChange={(event) => setSchedule(event.target.value as CleanupSchedule)} options={(Object.keys(SCHEDULE_WORDS) as CleanupSchedule[]).map((value) => ({ value, label: SCHEDULE_WORDS[value] }))} />
            </Field>
          </div>
          {preset.schedule !== "off" && (
            <div style={{ flex: "1 1 200px", maxWidth: 240 }}>
              <Field label="At most, per run">
                <WholeNumber min={1} max={CLEANUP_RUN_CAP} value={cap} onValue={setCap} />
              </Field>
            </div>
          )}
          {cap !== preset.scheduleCap && <Button variant="primary" loading={api.busy} onClick={() => patch({ scheduleCap: cap }, "Limit saved")}>Save limit</Button>}
        </Row>
        {preset.schedule !== "off" && (
          <div className="ui-muted">
            {preset.nextRunAt ? <>Next run: <DateTime value={preset.nextRunAt} /> (06:00 UTC). </> : preset.pausedAt ? "No run is scheduled while it is on hold. " : "No run is scheduled. Save the schedule again. "}
            {preset.baselineCount !== null ? `A run is compared with ${count(preset.baselineCount)}, the size you last had or approved. One that finds more than three times that, and at least 100 more, is held.` : "The first run has nothing to compare with, so only the per-run limit applies to it."}
          </div>
        )}
      </Stack>
    </Card>
  );
}

/** The account's saved cleanups, each with its schedule. */
export function SavedCleanups({ presets }: { presets: PresetView[] }) {
  if (presets.length === 0) {
    return (
      <Card>
        <EmptyState compact icon="star" title="No saved cleanups yet" description="Build a cleanup and press “Save this cleanup”. A saved one can also run on its own every week or month." action={<LinkButton href="/cleanup/new" variant="primary">New cleanup</LinkButton>} />
      </Card>
    );
  }
  return (
    <Stack gap={3}>
      {presets.map((preset) => (
        <SavedCleanup key={preset.id} preset={preset} />
      ))}
    </Stack>
  );
}
