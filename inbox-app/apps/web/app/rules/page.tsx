import { getDb, listRules } from "@app/db";
import { ApiButton } from "@/components/Buttons";
import { RuleForm } from "@/components/RuleForm";
import { currentAccount } from "@/lib/account";
import { describeAction } from "@/lib/labels";

export const dynamic = "force-dynamic";

const TRUST: Record<string, string> = {
  suggest: "Suggest only",
  auto_reversible: "Auto for reversible actions",
  auto_all: "Auto, including sending",
};

export default async function RulesPage() {
  const account = await currentAccount();
  if (!account) return null;
  const rules = await listRules(getDb(), account.id);

  return (
    <>
      <h1>Rules</h1>
      <p className="sub">Rules are checked top to bottom. Fixed conditions are tried first; the AI is only asked when they cannot decide.</p>

      {rules.length === 0 && <div className="empty">No rules yet.</div>}
      {rules.map((rule) => (
        <div className="card row" key={rule.id}>
          <div className="grow">
            <div className="title">
              {rule.name} {rule.kind === "lead_source" && <span className="pill good">Lead source</span>} {!rule.enabled && <span className="pill">Off</span>}
            </div>
            <div className="meta">
              {[
                rule.conditions.from && `from ${rule.conditions.from}`,
                rule.conditions.subject && `subject contains ${rule.conditions.subject}`,
                rule.leadSource && `trusted senders: ${rule.leadSource.trustedSenders.join(", ")}`,
                rule.instructions && `AI: “${rule.instructions}”`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <div className="meta">
              Then:{" "}
              {[rule.leadSource && `email the lead (up to ${rule.leadSource.dailyCap} a day)`, ...rule.actions.map((action) => describeAction(action.type, action.params ?? {}))]
                .filter(Boolean)
                .join(", ")}{" "}
              · {TRUST[rule.trustLevel]}
            </div>
          </div>
          <div className="buttons">
            <ApiButton url={`/api/rules/${rule.id}`} method="PATCH" body={{ enabled: !rule.enabled }}>
              {rule.enabled ? "Turn off" : "Turn on"}
            </ApiButton>
            <ApiButton url={`/api/rules/${rule.id}`} method="DELETE" className="danger" confirm={`Delete the rule “${rule.name}”?`}>
              Delete
            </ApiButton>
          </div>
        </div>
      ))}

      <h2>New rule</h2>
      <RuleForm />
    </>
  );
}
