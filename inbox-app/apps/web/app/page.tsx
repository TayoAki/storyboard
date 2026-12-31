import { getDb } from "@app/db";
import { ApiButton, AutoRefresh } from "@/components/Buttons";
import { currentAccount } from "@/lib/account";
import { describeAction, SOURCE_TEXT, STATUS_TEXT, STATUS_TONE, when } from "@/lib/labels";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const account = await currentAccount();
  if (!account) return null;
  const db = getDb();
  const decisions = await db.query("select * from decisions where mail_account_id = $1 order by created_at desc limit 50", [account.id]);
  const actions = decisions.length
    ? await db.query("select * from actions_log where decision_id = any($1) order by position", [decisions.map((d) => d.id)])
    : [];
  const dead = await db.query("select id, type, last_error, finished_at from jobs where status = 'dead' order by finished_at desc limit 20");
  const [queue] = await db.query("select count(*) filter (where status in ('queued','running'))::int as waiting from jobs");

  return (
    <>
      <AutoRefresh />
      <h1>Activity</h1>
      <p className="sub">
        Everything the app did, why, and an undo for anything reversible.
        {queue.waiting > 0 && ` ${queue.waiting} job(s) in progress.`}
      </p>

      {dead.length > 0 && (
        <>
          <h2>Failed after all retries</h2>
          {dead.map((job) => (
            <div className="card row" key={job.id}>
              <div className="grow">
                <div className="title">{job.type}</div>
                <div className="meta">{job.last_error}</div>
              </div>
              <ApiButton url={`/api/jobs/${job.id}/retry`}>Retry</ApiButton>
            </div>
          ))}
          <h2>Recent</h2>
        </>
      )}

      {decisions.length === 0 && <div className="empty">Nothing yet. Send a test email from the Sandbox inbox.</div>}

      {decisions.map((decision) => {
        const mine = actions.filter((action) => action.decision_id === decision.id);
        return (
          <div className="card" key={decision.id}>
            <div className="row">
              <div className="grow">
                <div className="title">{decision.subject}</div>
                <div className="meta">
                  {decision.from_email} · {when(decision.created_at)}
                </div>
                <div className="meta">
                  {decision.rule_name ? `Rule “${decision.rule_name}” via ${SOURCE_TEXT[decision.source] ?? decision.source}` : "No rule"}
                  {decision.source === "model" && decision.confidence != null && ` (confidence ${Number(decision.confidence).toFixed(2)})`}
                  {" · "}
                  {decision.reason}
                </div>
              </div>
              <span className={`pill ${STATUS_TONE[decision.status] ?? ""}`}>{STATUS_TEXT[decision.status] ?? decision.status}</span>
            </div>
            {mine.length > 0 && (
              <div className="actions">
                {mine.map((action) => (
                  <div className="action" key={action.id}>
                    <span>
                      {describeAction(action.type, action.params)}{" "}
                      <span className={`pill ${STATUS_TONE[action.status] ?? ""}`}>{STATUS_TEXT[action.status] ?? action.status}</span>{" "}
                      <span className="meta">{action.error ?? action.policy_reason}</span>
                    </span>
                    <span className="buttons">
                      {action.status === "applied" && action.inverse && <ApiButton url={`/api/actions/${action.id}/undo`}>Undo</ApiButton>}
                      {action.status === "applied" && !action.inverse && action.tier === 2 && <span className="meta">Sent, cannot be undone</span>}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
