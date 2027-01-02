import { aiConfigFromEnv, createPlannerDeps } from "@app/ai";
import { createDb, requeueStale, runOne, sweepTeams } from "@app/db";
import { createHandlers, defaultProviderFor } from "./pipeline";

const db = createDb();
const ai = aiConfigFromEnv();
const handlers = createHandlers({
  db,
  planner: createPlannerDeps(ai),
  plannerFor: (models) => createPlannerDeps({ ...ai, ...models }),
  deploymentModels: { classifyModel: ai.classifyModel, draftModel: ai.draftModel },
  confidenceThreshold: Number(process.env.CONFIDENCE_THRESHOLD ?? 0.7),
  providerFor: defaultProviderFor(db),
});

let running = true;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (running = false));

console.log("[worker] started");
let lastSweep = 0;
while (running) {
  if (Date.now() - lastSweep > 60_000) {
    const requeued = await requeueStale(db);
    if (requeued) console.log(`[worker] requeued ${requeued} stale job(s)`);
    await sweepTeams(db).catch((error) => console.error("[worker] teams", error));
    lastSweep = Date.now();
  }
  const worked = await runOne(db, handlers).catch((error) => {
    console.error("[worker] queue error", error);
    return false;
  });
  if (!worked) await new Promise((resolve) => setTimeout(resolve, 500));
}
await db.close();
console.log("[worker] stopped");
