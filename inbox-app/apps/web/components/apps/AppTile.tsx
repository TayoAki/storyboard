import type { App, Connection } from "@app/db";
import Link from "next/link";
import { ConnectionBadge } from "@/components/tools/status";
import { Badge } from "@/components/ui";
import { AppLogo } from "./AppLogo";
import { ConnectApp } from "./AppControls";

const count = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "action" : "actions"}`;
/** One app in the list. */
export function AppTile({ app, connected }: { app: App; connected: boolean }) {
  return (
    <li className="app-tile">
      <header><AppLogo name={app.name} logo={app.logo} /><div><Link href={`/apps/${app.slug}`}>{app.name}</Link><div><small>{count(app.actions)}</small></div></div></header>
      <p>{app.description}</p>
      <footer>
        <small>{app.way === "open" ? "No sign-in needed" : app.way === "key" ? "Needs a key" : ""}</small>
        {connected ? <Badge tone="good" icon="check">Connected</Badge> : app.ready ? <ConnectApp slug={app.slug} name={app.name} way={app.way}>Connect</ConnectApp> : <Badge>Needs setting up</Badge>}
      </footer>
    </li>
  );
}
/** One that is connected. */
export function YourApp({ connection, logo }: { connection: Connection; logo: string | null }) {
  return (
    <li className="app-tile">
      <header><AppLogo name={connection.name} logo={logo} /><div><Link href={`/apps/${connection.app}?account=${connection.id}`}>{connection.name}</Link><div><small>{count(connection.tools)}</small></div></div></header>
      <p>{connection.error ?? ""}</p>
      <footer><ConnectionBadge status={connection.status} />{connection.status === "failed" && connection.appAccountId && <ConnectApp slug={connection.app!} name={connection.name} way="sign_in" again={connection.id}>Sign in again</ConnectApp>}</footer>
    </li>
  );
}
