import Link from "next/link";
import { getDb } from "@app/db";
import { Badge } from "@/components/ui";
import { Band, Hero, Ledger } from "@/components/site/parts";
import { pageMeta } from "@/lib/site/config";
import { serviceState } from "@/lib/site/status";

export const generateMetadata = () => pageMeta({ title: "Status", description: "Whether this installation is working right now.", path: "/status" });

const MAIL = {
  idle: { tone: "good", label: "Nothing waiting", text: "No email is waiting to be handled. With nothing to do, this check cannot tell whether the background worker is running." },
  working: { tone: "good", label: "Working", text: "Email is being handled as it arrives." },
  late: { tone: "warn", label: "Slow or stopped", text: "" },
  unknown: { tone: "bad", label: "Not known", text: "This cannot be checked while the database is out of reach." },
} as const;

export default async function StatusPage() {
  const state = await serviceState(getDb());
  const mail = MAIL[state.mail];
  const fine = state.database && state.mail !== "late";
  const minutes = Math.max(1, Math.round(state.oldestSeconds / 60));
  return (
    <>
      <Hero title={fine ? "It is working" : state.database ? "Email is being handled late" : "Something is down"} lead="Checked just now, when you opened this page. Reload to check again." />
      <Band title="This installation">
        <Ledger
          rows={[
            { term: "This website", detail: <><Badge tone="good" icon="check">Working</Badge> You are reading it.</> },
            { term: "Database", detail: state.database ? <><Badge tone="good" icon="check">Working</Badge> It answered.</> : <><Badge tone="bad" icon="x-circle">Not reachable</Badge> Nothing in the app works without it. New email stays in your mailbox.</> },
            { term: "Handling email", detail: <><Badge tone={mail.tone}>{mail.label}</Badge> {state.mail === "late" ? `Something has been waiting for about ${minutes.toLocaleString("en-US")} ${minutes === 1 ? "minute" : "minutes"}. Nothing is lost: it is picked up when the worker runs.` : mail.text}</> },
          ]}
        />
      </Band>
      <Band title="What this page does not show">
        <div className="site-prose">
          <ul>
            <li>Past problems. No history is kept.</li>
            <li>The AI service, Composio or your mail provider. They have status pages of their own.</li>
          </ul>
          <p>Signed in? <Link href="/help/when-something-fails">The Failures screen</Link> lists what went wrong for your own mailbox.</p>
        </div>
      </Band>
    </>
  );
}
