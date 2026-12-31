"use client";

import { cleanFileName, fileProblem, formatBytes } from "@app/core";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Alert, Button, Card, ProgressBar, Row, Stack, useToast } from "@/components/ui";
import { uploadFile } from "@/lib/upload";

/** Add files to the library, one after another, with progress. */
export function AddFiles({ maxBytes }: { maxBytes: number }) {
  const router = useRouter();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState<{ name: string; share: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);

  async function add(files: File[]) {
    setProblems([]);
    let added = 0;
    for (const file of files) {
      const name = cleanFileName(file.name);
      const problem = fileProblem({ name, size: file.size }, maxBytes);
      if (problem) {
        setProblems((list) => [...list, problem]);
        continue;
      }
      setNow({ name, share: 0 });
      const reply = await uploadFile<{ id: string }>(`/api/files?name=${encodeURIComponent(name)}`, file, (share) => setNow({ name, share })).done;
      if (reply.ok) added++;
      else setProblems((list) => [...list, `${name}: ${reply.error}`]);
    }
    setNow(null);
    if (added > 0) {
      toast.success(added === 1 ? "File added" : `${added} files added`, "Open it to choose which rules attach it.");
      router.refresh();
    }
  }

  return (
    <Card title="Add files" description={`Price lists, terms, forms: anything you often send. Up to ${formatBytes(maxBytes)} each.`}>
      <Stack gap={3}>
        <Row>
          <Button variant="primary" icon="upload" loading={now !== null} onClick={() => input.current?.click()}>Choose files</Button>
          <input ref={input} type="file" multiple hidden aria-label="Files to add" onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ""; void add(files); }} />
        </Row>
        {now && <ProgressBar label={`Adding ${now.name}`} value={Math.round(now.share * 100)} />}
        {problems.length > 0 && <Alert tone="bad" title={problems.length === 1 ? "One file was not added" : `${problems.length} files were not added`}>{problems.map((problem) => <div key={problem} style={{ overflowWrap: "anywhere" }}>{problem}</div>)}</Alert>}
      </Stack>
    </Card>
  );
}
