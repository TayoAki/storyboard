"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, Card, Checkbox, Field, FormActions, Grow, Input, LinkButton, RadioGroup, Row, Stack, useApi, useToast } from "@/components/ui";
import { draftFromRule, emptyDraft, fieldErrors, payloadFromDraft, validateDraft, type RuleDraft, type SavedRule } from "./draft";
import { ConversationSection } from "./ConversationSection";
import { AlsoCheckSection, type NeighbourRule } from "./AlsoCheck";
import { LeadEmailSection, LeadWhenSection } from "./LeadSection";
import { RuleSummaryCard } from "./RuleSummary";
import { ThenSection } from "./ThenSection";
import { TrustSection } from "./TrustSection";
import { WhenSection } from "./WhenSection";

type Issue = { path: string; message: string };

/**
 * Create a rule, or edit one when `rule` is given. Checks run in the browser
 * as the user types (the same schema the API uses) and each problem shows
 * under its field once that field was touched or Save was pressed. `rules` is
 * the whole list in order, to say what this rule's place in it means.
 */
export function RuleBuilder({ rule, rules = [] }: { rule?: SavedRule & { id: string }; rules?: NeighbourRule[] }) {
  const router = useRouter();
  const api = useApi();
  const toast = useToast();
  const [draft, setDraft] = useState<RuleDraft>(() => (rule ? draftFromRule(rule) : emptyDraft()));
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  const payload = useMemo(() => payloadFromDraft(draft), [draft]);
  const errors = useMemo(() => validateDraft(draft), [draft]);
  const problems = Object.keys(errors).length;

  const set = (patch: Partial<RuleDraft>, ...keys: string[]) => {
    setDraft((current) => ({ ...current, ...patch }));
    if (keys.length) setTouched((current) => new Set([...current, ...keys]));
    if (Object.keys(serverErrors).length) setServerErrors({});
  };
  const error = (key: string) => serverErrors[key] ?? (showAll || touched.has(key) ? errors[key] : undefined);
  const section = { draft, set, error };
  const lead = draft.kind === "lead_source";

  async function save() {
    setShowAll(true);
    if (problems > 0) {
      toast.error("The rule is not ready to save", problems === 1 ? Object.values(errors)[0] : `${problems} things need fixing. They are marked in the form.`);
      return;
    }
    const result = await api.run<{ id: string; issues?: Issue[] }>(rule ? `/api/rules/${rule.id}` : "/api/rules", { method: rule ? "PUT" : "POST", body: payload });
    if (!result.ok) {
      // The server says a name is taken, or (rarely) finds something the browser did not.
      if (/name already exists/i.test(result.error)) setServerErrors({ name: result.error });
      else setServerErrors(fieldErrors(payload, [{ path: "form", message: result.error }]));
      return;
    }
    toast.success(rule ? "Changes saved" : "Rule created", draft.name.trim());
    if (!rule) router.push(`/rules/${result.data.id}`);
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Row align="start" gap={5}>
        <Grow style={{ flexBasis: 460 }}>
          <Stack gap={4}>
            <Card>
              <Stack gap={4}>
                <Field label="Rule name" required error={error("name")}>
                  <Input value={draft.name} onChange={(event) => set({ name: event.target.value }, "name")} placeholder="Receipts" maxLength={80} data-autofocus />
                </Field>
                <RadioGroup
                  label="What kind of rule?"
                  name="kind"
                  value={draft.kind}
                  onChange={(kind) => set({ kind: kind as RuleDraft["kind"] })}
                  options={[
                    { value: "standard", label: "Sort and handle emails", hint: "Label, archive, draft or send a fixed reply, or forward emails that match." },
                    { value: "lead_source", label: "Email new leads", hint: "When your form tool reports a lead, send that person your template." },
                  ]}
                />
                <Checkbox label="Rule is on" hint="A rule that is off is skipped." checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
              </Stack>
            </Card>

            {lead ? <LeadWhenSection {...section} /> : <WhenSection {...section} />}
            {lead && <LeadEmailSection {...section} />}
            <ThenSection {...section} />
            {!lead && <ConversationSection {...section} />}
            <AlsoCheckSection {...section} rules={rules} ruleId={rule?.id} />
            <TrustSection step={4} rule={payload} value={draft.trustLevel} onChange={(trustLevel) => set({ trustLevel })} />

            <FormActions error={serverErrors.form ?? (api.error && !serverErrors.name ? api.error : undefined)}>
              <Button type="submit" variant="primary" loading={api.busy}>
                {rule ? "Save changes" : "Create rule"}
              </Button>
              <LinkButton href="/rules">{rule ? "Back to rules" : "Cancel"}</LinkButton>
            </FormActions>
          </Stack>
        </Grow>
        <div style={{ flex: "1 1 260px", maxWidth: 420, minWidth: 0, position: "sticky", top: "var(--s-4)" }}>
          <RuleSummaryCard rule={payload} problems={problems} />
        </div>
      </Row>
    </form>
  );
}
