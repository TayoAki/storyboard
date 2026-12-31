import { randomBytes } from "node:crypto";
import type { StepValues } from "@app/core";
import { createConnection, listConnections, listDefinitions, runUntilEmpty, saveStep, setToolAllowed, type Db } from "@app/db";
import type { ToolServer } from "../../../packages/db/test/tool-server";
import { ACCOUNT, engineFor, fakePlanner, handlersFor } from "./harness";

process.env.APP_ENCRYPTION_KEY ??= randomBytes(32).toString("base64");

export const drain = (db: Db, planner = fakePlanner()) => runUntilEmpty(db, handlersFor(engineFor(db, planner)), { backoffSeconds: 0 });

/** Connect to a server, let the worker look at it, and allow its tools. Returns ids by tool name. */
export async function connect(db: Db, server: ToolServer, secret?: string) {
  const made = await createConnection(db, ACCOUNT, { name: "Notes", url: server.url, secret });
  if (!made.ok) throw new Error(made.error);
  await drain(db);
  const tools: Record<string, string> = {};
  for (const tool of await listDefinitions(db, ACCOUNT, made.id)) {
    await setToolAllowed(db, ACCOUNT, tool.id, { fingerprint: tool.fingerprint });
    tools[tool.name] = tool.id;
  }
  return { id: made.id, tools };
}
export async function step(db: Db, toolId: string, values: StepValues, name = "Note it"): Promise<string> {
  const saved = await saveStep(db, ACCOUNT, { name, toolId, values });
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  return saved.id;
}
export const onlyConnection = async (db: Db) => (await listConnections(db, ACCOUNT))[0]!;
