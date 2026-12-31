import { getDb } from "@app/db";
import { AutoRefresh, ReviewControls } from "@/components/Buttons";
import { currentAccount } from "@/lib/account";
import { describeAction, SOURCE_TEXT, when } from "@/lib/labels";

export const dynamic = "force-dynamic";

export default async function ReviewPage() {
  const account = await currentAccount();
  if (!account) return null;
  const items = await getDb().query(
    `select a.id, a.type, a.params, a.policy_reason, a.tier, d.subject, d.from_email, d.rule_name, d.source, d.confidence, d.reason, d.created_at
     from actions_log a join decisions d on d.id = a.decision_id
     where d.mail_account_id = $1 and a.status = 'awaiting_approval' order by d.created_at desc, a.position`,
    [account.id],
  );

  return (
    <>
      <AutoRefresh seconds={5} />
      <h1>Review queue</h1>
      <p className="sub">Actions that will not run until you approve them: anything outbound that is not fully trusted, and anything the AI was unsure about.</p>
      {items.length === 0 && <div className="empty">Nothing is waiting for you.</div>}
      {items.map((item) => {
        const editable = ["send_lead_email", "reply", "draft_reply"].includes(item.type);
        return (
          <div className="card" key={item.id}>
            <div className="row">
              <div className="grow">
                <div className="title">{describeAction(item.type, item.params)}</div>
                <div className="meta">
                  For “{item.subject}” from {item.from_email} · {when(item.created_at)}
                </div>
                <div className="meta">
                  Rule “{item.rule_name}” via {SOURCE_TEXT[item.source] ?? item.source}
                  {item.source === "model" && ` (confidence ${Number(item.confidence).toFixed(2)})`} · {item.reason}
                </div>
              </div>
              <span className="pill warn">{item.policy_reason}</span>
            </div>
            {item.params.subject && <div className="meta" style={{ marginTop: 8 }}>Subject: {item.params.subject}</div>}
            <ReviewControls actionId={item.id} body={editable ? (item.params.body ?? "") : undefined} />
          </div>
        );
      })}
    </>
  );
}
