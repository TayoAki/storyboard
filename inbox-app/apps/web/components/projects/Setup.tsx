"use client";

import type { ProjectRun, Proposal } from "@app/db";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { refreshOverview } from "@/components/mail/mail-overview";
import { apiRequest, Badge, Button, Card, DropdownMenu, EmptyState, ErrorState, Field, FormActions, Input, LinkButton, Row, Skeleton, Stack, Switch, useApi, useToast } from "@/components/ui";

const working = (run: ProjectRun | null) => run?.status === "queued" || run?.status === "running";
type Draft = Proposal & { key: number };

/** One screen and one yes: the AI's list of projects, to rename, merge or take from. Nothing is made before "Make these projects". */
export function ProjectSetup({ initial }: { initial: ProjectRun | null }) {
  const [run, setRun] = useState(initial);
  const [late, setLate] = useState(false);
  const toast = useToast();
  const busy = working(run);
  const start = async () => {
    const result = await apiRequest<{ id: string }>("/api/projects/setup", { method: "POST" });
    if (!result.ok) return void toast.error("Could not start", result.error);
    setLate(false);
    setRun({ id: result.data.id, kind: "suggest", status: "queued", proposal: null, error: null, createdAt: new Date() });
  };
  useEffect(() => {
    if (!busy) return;
    const look = setInterval(async () => {
      const result = await apiRequest<{ run: ProjectRun | null }>("/api/projects/setup", { method: "GET" });
      if (result.ok && result.data.run) setRun(result.data.run);
    }, 1500);
    const slow = setTimeout(() => setLate(true), 60_000);
    return () => { clearInterval(look); clearTimeout(slow); };
  }, [busy]);

  if (busy) return <Card title="Reading your recent email" description={late ? "This takes longer than usual. You can leave this page: the list will be here when you come back." : "Looking for the work, clients and events your conversations are about. This takes up to a minute."}><div aria-busy="true"><Skeleton lines={6} /></div></Card>;
  if (run?.status === "failed") return <ErrorState title="The list could not be made" message={`${run.error}.`} action={<Button onClick={() => void start()}>Try again</Button>} />;
  if (run?.status === "ready" && run.proposal?.length) return <Review key={run.id} run={run} proposal={run.proposal} onAgain={() => void start()} />;
  if (run?.status === "ready") return <EmptyState icon="search" title="No projects found" description="Your recent email is not about a few pieces of work that the AI could tell apart. Make a project by hand, and add a line about what belongs in it." action={<Row gap={2}><LinkButton variant="primary" href="/projects">To your projects</LinkButton><Button onClick={() => void start()}>Look again</Button></Row>} />;
  return <EmptyState icon="grid" title="Let the AI find your projects" description="It reads who wrote, the subject and the preview of your 200 most recent conversations, and suggests a short list. You change it before anything is made." action={<Button variant="primary" icon="zap" onClick={() => void start()}>Find my projects</Button>} />;
}

function Review({ run, proposal, onAgain }: { run: ProjectRun; proposal: Proposal[]; onAgain: () => void }) {
  const [drafts, setDrafts] = useState<Draft[]>(() => proposal.map((project, key) => ({ ...project, key })));
  const [auto, setAuto] = useState(true);
  const api = useApi();
  const toast = useToast();
  const router = useRouter();
  const list = useRef<HTMLDivElement>(null);
  const undos = useRef<number[]>([]);
  const change = (key: number, patch: Partial<Draft>) => setDrafts((all) => all.map((draft) => (draft.key === key ? { ...draft, ...patch } : draft)));
  const undoable = (next: Draft[], title: string) => {
    const before = drafts;
    setDrafts(next);
    list.current?.focus();
    undos.current.push(toast({ title, tone: "good", action: { label: "Undo", onClick: () => setDrafts(before) } }));
  };
  const drop = (draft: Draft) => undoable(drafts.filter((entry) => entry !== draft), `Left out ${draft.name}`);
  const merge = (from: Draft, into: Draft) => undoable(
    drafts.filter((entry) => entry !== from).map((entry) => (entry === into ? { ...into, about: [into.about, from.about].filter(Boolean).join(" ").slice(0, 1000), threads: [...into.threads, ...from.threads] } : entry)),
    `${from.name} is now part of ${into.name}`,
  );
  const accept = async () => {
    const result = await api.run<{ projects: number; threads: number }>("/api/projects/setup/accept", { method: "POST", body: { runId: run.id, auto, projects: drafts.map(({ name, about, threads }) => ({ name, about, threadIds: threads.map((thread) => thread.threadId) })) } });
    if (!result.ok) return;
    undos.current.forEach(toast.dismiss); // nothing left to undo here
    refreshOverview();
    toast.success(result.data.projects === 1 ? "1 project is ready" : `${result.data.projects} projects are ready`, `${result.data.threads} conversations are in them.`);
    router.push("/projects");
  };
  return (
    <div ref={list} tabIndex={-1} style={{ outline: "none" }}>
      <Stack gap={4}>
        {drafts.map((draft) => {
          const others = drafts.filter((entry) => entry !== draft);
          const more = draft.threads.length - 3;
          return (
            <Card key={draft.key}>
              <Stack gap={3}>
                <Row gap={3} align="end">
                  <div style={{ flex: "1 1 220px" }}><Field label="Name"><Input value={draft.name} maxLength={100} disabled={draft.exists} onChange={(event) => change(draft.key, { name: event.target.value })} /></Field></div>
                  <Row gap={2}>
                    {others.length > 0 && <DropdownMenu label={`Merge ${draft.name}`} placement="bottom-end" trigger={<Button iconEnd="chevron-down" aria-label={`Merge ${draft.name} into another`}>Merge into</Button>} items={others.map((other) => ({ label: other.name, onSelect: () => merge(draft, other) }))} />}
                    <Button icon="close" aria-label={`Leave out ${draft.name}`} onClick={() => drop(draft)}>Leave out</Button>
                  </Row>
                </Row>
                {draft.exists && <div><Badge tone="info">You have this project already. These conversations are added to it.</Badge></div>}
                {!draft.exists && <Field label="What belongs in it" hint="The AI goes by this when it files new email."><Input value={draft.about} maxLength={1000} onChange={(event) => change(draft.key, { about: event.target.value })} /></Field>}
                <div>
                  <span className="ui-muted">{draft.threads.length} conversations</span>
                  <ul style={{ margin: "var(--s-1) 0 0", paddingLeft: "var(--s-5)", overflowWrap: "anywhere" }}>
                    {draft.threads.slice(0, 3).map((thread) => <li key={thread.threadId}>{thread.subject || "(no subject)"} <span className="ui-muted">{thread.from}</span></li>)}
                    {more > 0 && <li className="ui-muted">and {more} more</li>}
                  </ul>
                </div>
              </Stack>
            </Card>
          );
        })}
        {drafts.length === 0
          ? <EmptyState title="You left everything out" description="Have the AI look again, or make a project by hand." action={<Button onClick={onAgain}>Look again</Button>} />
          : (
            <Card>
              <Stack gap={4}>
                <Switch label="File new email by itself" hint="The AI puts new conversations in these projects. When it is not sure, it asks you. You can undo any of it." checked={auto} onChange={(event) => setAuto(event.target.checked)} />
                <FormActions error={api.error}><Button variant="primary" loading={api.busy} onClick={() => void accept()}>{drafts.length === 1 ? "Make this project" : `Make these ${drafts.length} projects`}</Button><Button onClick={onAgain}>Look again</Button></FormActions>
              </Stack>
            </Card>
          )}
      </Stack>
    </div>
  );
}
