"use client";

import type { FileNaming } from "@app/core";
import { Button, Card, Field, Select, Stack, Switch, useApi, useToast } from "@/components/ui";

const NAMINGS: { value: FileNaming; label: string }[] = [
  { value: "month", label: "2027-01 Harbour Street invoice.pdf" },
  { value: "day", label: "2027-01-05 Harbour Street invoice.pdf" },
  { value: "name", label: "Harbour Street invoice 2027-01.pdf" },
  { value: "original", label: "As the sender named it" },
];

/** Whether the AI files by itself, the one pattern for file names, and a look through older mail. */
export function FilingSettings({ auto, naming, manage, act, problem }: { auto: boolean; naming: FileNaming; manage: boolean; act: boolean; /** Why the AI could not file lately. */ problem: string | null }) {
  const api = useApi();
  const scan = useApi();
  const toast = useToast();
  const save = async (change: { auto?: boolean; naming?: FileNaming }, done: string) => {
    const result = await api.run("/api/projects/settings", { method: "PUT", body: change });
    if (result.ok) toast.success(done);
    else toast.error("Could not save it", result.error);
  };
  return (
    <Card title="How mail is filed" description="Filing only changes where you find things here. Nothing in your mailbox is moved, labelled or archived.">
      <Stack gap={4}>
        <Switch label="File new email by itself" hint={problem ? `${problem}. Email that waits is tried again with the next one that arrives.` : "The AI puts new conversations in the project they are about. When it is not sure, it asks you."} checked={auto} disabled={!manage || api.busy} onChange={(event) => void save({ auto: event.target.checked }, event.target.checked ? "New email is filed from now on" : "New email is no longer filed")} />
        <Field label="Names of files" hint="For every project. The names in your emails stay as they are.">
          <Select value={naming} options={NAMINGS} disabled={!manage || api.busy} onChange={(event) => void save({ naming: event.target.value as FileNaming }, "Names changed")} />
        </Field>
        {act && (
          <div>
            <Button icon="refresh" loading={scan.busy} onClick={async () => {
              const result = await scan.run<{ threads: number }>("/api/projects/scan", { method: "POST" });
              if (!result.ok) return void toast.error("Could not start", result.error);
              const { threads } = result.data;
              toast.success(threads === 0 ? "Nothing new to go through" : `Going through ${threads === 1 ? "1 conversation" : `${threads} conversations`}`, threads === 0 ? "Recent mail was looked at already." : "They appear in your projects as they are filed.");
            }}>File older email too</Button>
          </div>
        )}
      </Stack>
    </Card>
  );
}
