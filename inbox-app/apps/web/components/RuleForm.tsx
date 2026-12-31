"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const SIMPLE_ACTIONS = [
  ["archive", "Archive"],
  ["mark_read", "Mark read"],
  ["star", "Star"],
  ["draft_reply", "Draft a reply (AI writes, you review)"],
] as const;

export function RuleForm() {
  const router = useRouter();
  const [kind, setKind] = useState<"standard" | "lead_source">("standard");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(form: FormData) {
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const actions: { type: string; params?: Record<string, string> }[] = [];
    if (text("label")) actions.push({ type: "label", params: { label: text("label") } });
    for (const [type] of SIMPLE_ACTIONS) if (form.get(`action_${type}`)) actions.push({ type });
    if (text("forwardTo")) actions.push({ type: "forward", params: { to: text("forwardTo") } });

    const conditions: Record<string, string> = {};
    if (text("from")) conditions.from = text("from");
    if (text("subject")) conditions.subject = text("subject");

    const payload = {
      name: text("name"),
      kind,
      instructions: text("instructions") || null,
      conditions,
      trustLevel: text("trustLevel"),
      actions,
      leadSource:
        kind === "lead_source"
          ? {
              trustedSenders: text("trustedSenders").split(",").map((value) => value.trim()).filter(Boolean),
              template: { subject: text("templateSubject"), body: text("templateBody") },
              dailyCap: Number(text("dailyCap") || 20),
            }
          : null,
    };

    setBusy(true);
    const response = await fetch("/api/rules", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    setBusy(false);
    if (!response.ok) return setError((await response.json().catch(() => ({}))).error ?? "Could not save the rule");
    setError(null);
    router.refresh();
  }

  return (
    <form className="card stack" action={submit}>
      <div className="two">
        <label>
          Rule name
          <input type="text" name="name" required placeholder="Receipts" />
        </label>
        <label>
          Type
          <select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
            <option value="standard">Standard rule</option>
            <option value="lead_source">Lead source (email new leads)</option>
          </select>
        </label>
      </div>

      {kind === "standard" ? (
        <>
          <div className="two">
            <label>
              From (exact address or @domain, comma-separated)
              <input type="text" name="from" placeholder="@stripe.com" />
            </label>
            <label>
              Subject contains (comma-separated)
              <input type="text" name="subject" placeholder="receipt, invoice" />
            </label>
          </div>
          <label>
            Or describe it in plain English (the AI decides; leave empty to use only the fixed conditions)
            <textarea name="instructions" placeholder="Newsletters and marketing emails I did not ask for" />
          </label>
        </>
      ) : (
        <>
          <label>
            Trusted senders: the address your form tool sends lead notifications from (comma-separated)
            <input type="text" name="trustedSenders" placeholder="notifications@typeform.com" />
          </label>
          <div className="two">
            <label>
              Email subject
              <input type="text" name="templateSubject" placeholder="Thanks for getting in touch, {{first_name}}" />
            </label>
            <label>
              Daily cap
              <input type="number" name="dailyCap" defaultValue={20} min={1} max={200} />
            </label>
          </div>
          <label>
            Email text. Placeholders: {"{{first_name}}"}, {"{{name}}"}, {"{{company}}"}
            <textarea name="templateBody" placeholder={"Hi {{first_name}},\n\nThanks for reaching out. I will be in touch shortly."} />
          </label>
          <label>
            Also catch leads from other senders, described in plain English (these always wait for your approval)
            <textarea name="instructions" placeholder="Any email that introduces a potential customer" />
          </label>
        </>
      )}

      <div className="two">
        <label>
          Add label
          <input type="text" name="label" placeholder={kind === "lead_source" ? "Lead" : "Receipts"} />
        </label>
        <label>
          Forward to (a fixed address you choose)
          <input type="email" name="forwardTo" placeholder="books@yourcompany.com" />
        </label>
      </div>
      <div className="checks">
        {SIMPLE_ACTIONS.map(([type, label]) => (
          <label key={type}>
            <input type="checkbox" name={`action_${type}`} /> {label}
          </label>
        ))}
      </div>

      <label>
        How much to trust this rule
        <select name="trustLevel" defaultValue={kind === "lead_source" ? "auto_all" : "auto_reversible"} key={kind}>
          <option value="suggest">Suggest only: ask me before every action</option>
          <option value="auto_reversible">Run reversible actions; ask before sending anything</option>
          <option value="auto_all">Also send automatically when the safety checks pass</option>
        </select>
      </label>

      {error && <div className="error">{error}</div>}
      <div>
        <button className="primary" disabled={busy}>Save rule</button>
      </div>
    </form>
  );
}
