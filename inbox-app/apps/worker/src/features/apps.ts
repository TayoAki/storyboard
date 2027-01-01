import { accountInUse, APP_JOBS, appsFromEnv, CATALOGUE_JOB, saveCatalogue } from "@app/db";
import { registerHandler } from "../hooks";
import type { Engine } from "../pipeline";

/** Keeping the list of apps, and giving access back. Running an app's actions is in tools.ts, with every other tool. */
const client = (engine: Engine) => {
  const apps = engine.apps === undefined ? appsFromEnv() : engine.apps;
  if (!apps) throw new Error("COMPOSIO_API_KEY is missing, so apps cannot be reached.");
  return apps;
};

registerHandler(CATALOGUE_JOB, async (engine) => {
  const count = await saveCatalogue(engine.db, await client(engine).catalogue());
  console.log(`[apps] ${count} apps listed`);
});

/** A connection is gone, or stands on another account now. Its name is checked there before anything is removed. */
registerHandler(APP_JOBS.disconnect, async (engine, job) => {
  const { connectionId, appAccountId } = job.payload as { connectionId: string; appAccountId: string };
  if (await accountInUse(engine.db, appAccountId)) return;
  await client(engine).disconnect(connectionId, appAccountId);
});

/** An hour after a sign-in was started: what never became a connection is cleared away. */
registerHandler(APP_JOBS.leftover, async (engine, job) => {
  const { connectionId, appAccountId } = job.payload as { connectionId: string; appAccountId: string };
  if (!(await accountInUse(engine.db, appAccountId))) await client(engine).disconnect(connectionId, appAccountId);
});
