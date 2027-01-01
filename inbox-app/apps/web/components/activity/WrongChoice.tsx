"use client";

import type { CorrectionOptions } from "@app/db";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiRequest, Button, Dialog, ErrorState, Icon, RadioGroup, Skeleton, Stack, useToast } from "@/components/ui";
import { actionList } from "./shared";
import "./activity.css";

type Reach = "sender" | "domain" | "once";
const NONE = "-";
const quoted = (names: string[]) => names.map((name) => `“${name}”`).join(" and ");

/** What will change, in one sentence, before it is done. */
export function correctionPlan(options: CorrectionOptions, choice: string, reach: Reach): string {
  const rule = options.rules.find((entry) => entry.id === choice);
  const wrong = options.used.filter((entry) => entry.id !== choice).map((entry) => entry.name);
  const now = [wrong.length > 0 && `take back what ${quoted(wrong)} did`, rule && `use “${rule.name}” for this email`].filter(Boolean).join(" and ");
  const first = `The app will ${now}.`;
  if (reach === "once") return `${first} Your rules stay as they are.`;
  const who = reach === "domain" ? `everyone at ${options.domain}` : options.from;
  const later = [rule && `“${rule.name}” always takes email from ${who}`, wrong.length > 0 && `${quoted(wrong)} never ${rule ? "does" : `takes email from ${who}`}`].filter(Boolean).join(", and ");
  return `${first} From now on, ${later}.`;
}

/** "Wrong choice?": pick what should have happened. The app puts this email right and, if wanted, changes the rules to match. */
export function WrongChoice({ decisionId, onDone }: { decisionId: string; onDone?: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<CorrectionOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [reach, setReach] = useState<Reach>("sender");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setOptions(null);
    setError(null);
    setChoice(null);
    setReach("sender");
    apiRequest<CorrectionOptions>(`/api/decisions/${encodeURIComponent(decisionId)}/correct`, { method: "GET" }).then((result) => {
      if (!current) return;
      if (result.ok) setOptions(result.data);
      else setError(result.error);
    });
    return () => {
      current = false;
    };
  }, [open, decisionId]);

  const save = async () => {
    if (!options || !choice) return;
    setBusy(true);
    const result = await apiRequest(`/api/decisions/${encodeURIComponent(decisionId)}/correct`, { body: { ruleId: choice === NONE ? null : choice, reach } });
    setBusy(false);
    if (!result.ok) return void toast.error("That did not work", result.error);
    setOpen(false);
    toast.success("Putting it right", reach === "once" ? "Only this email changes." : "Your rules are changed too.");
    // The worker needs a moment; show the result without a reload.
    for (const wait of [1200, 4000]) setTimeout(() => (onDone ? onDone() : router.refresh()), wait);
  };

  const used = options?.used.map((entry) => entry.name) ?? [];
  const only = options && options.used.length === 1 ? options.used[0]!.id : undefined;
  return (
    <>
      <Button size="sm" variant="ghost" icon="alert" onClick={() => setOpen(true)}>Wrong choice?</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="What should have happened?"
        description={options ? `“${options.subject || "(no subject)"}” from ${options.from}. ${used.length > 0 ? `The app used ${quoted(used)}.` : "No rule fitted it."}` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!choice} loading={busy} onClick={save}>Put it right</Button>
          </>
        }
      >
        {error ? <ErrorState compact message={error} /> : !options ? <Skeleton lines={5} /> : (
          <Stack gap={4}>
            <div className="act-choices">
              <RadioGroup
                label="This email should go to"
                name={`choice-${decisionId}`}
                value={choice ?? ""}
                onChange={setChoice}
                options={[
                  ...(used.length > 0 ? [{ value: NONE, label: "No rule", hint: "Leave it in my inbox" }] : []),
                  ...options.rules.filter((rule) => rule.id !== only).map((rule) => ({
                    value: rule.id, label: rule.name,
                    hint: rule.actions.length > 0 ? actionList(rule.actions.map((action) => ({ type: action.type, params: action.params ?? {} }))) : undefined,
                  })),
                ]}
              />
            </div>
            <p className="ui-muted" style={{ margin: 0 }}>None of these? <Link href="/rules/new">Describe a new rule</Link>.</p>
            {choice && (
              <RadioGroup
                label="From now on, do the same for"
                name={`reach-${decisionId}`}
                value={reach}
                onChange={(value) => setReach(value as Reach)}
                options={[
                  { value: "sender", label: `Every email from ${options.from}` },
                  ...(options.domain ? [{ value: "domain", label: `Everyone at ${options.domain}` }] : []),
                  { value: "once", label: "Nothing else, only this email" },
                ]}
              />
            )}
            {choice && <p className="act-plan" role="status"><Icon name="info" size={16} /><span>{correctionPlan(options, choice, reach)}</span></p>}
          </Stack>
        )}
      </Dialog>
    </>
  );
}
