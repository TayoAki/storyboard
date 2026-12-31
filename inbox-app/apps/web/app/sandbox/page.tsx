import { getDb, listSandbox } from "@app/db";
import { AutoRefresh } from "@/components/Buttons";
import { SimulateForm } from "@/components/SimulateForm";
import { currentAccount } from "@/lib/account";
import { when } from "@/lib/labels";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { inbound: "Received", sent: "Sent", draft: "Draft" };

export default async function SandboxPage() {
  const account = await currentAccount();
  if (!account) return null;
  if (account.provider !== "sandbox") return <div className="empty">This account uses a real mailbox, so the sandbox is off.</div>;
  const messages = await listSandbox(getDb(), account.id);

  return (
    <>
      <AutoRefresh />
      <h1>Sandbox inbox</h1>
      <p className="sub">A fake mailbox for trying rules safely. Nothing here reaches a real person.</p>
      <SimulateForm />

      <h2>Mailbox</h2>
      {messages.length === 0 && <div className="empty">Empty.</div>}
      {messages.map((message) => (
        <div className="card" key={message.id}>
          <div className="row">
            <div className="grow">
              <div className="title">{message.subject}</div>
              <div className="meta">
                {message.kind === "inbound" ? `From ${message.fromEmail}` : `To ${message.toEmail}`} · {when(message.createdAt)}
              </div>
            </div>
            <div className="buttons">
              <span className={`pill ${message.kind === "sent" ? "warn" : ""}`}>{KIND[message.kind]}</span>
              {message.labels.map((label) => (
                <span className="pill good" key={label}>{label}</span>
              ))}
              {message.archived && <span className="pill">Archived</span>}
              {message.starred && <span className="pill">Starred</span>}
              {message.kind === "inbound" && message.isRead && <span className="pill">Read</span>}
              {!message.authPass && <span className="pill bad">Failed authentication</span>}
            </div>
          </div>
          <pre className="body">{message.body}</pre>
        </div>
      ))}
    </>
  );
}
