/**
 * Run items through an async function with a bounded number in flight,
 * retries for transient failures, and the ability to resume: items whose
 * result is already known are not run again. Results come back in item order
 * whatever order the work finished in.
 */
export type PoolOptions<I extends { id: string }, R> = {
  items: I[];
  run: (item: I, attempt: number) => Promise<R>;
  /** Results from an earlier, interrupted run, by item id. */
  done?: ReadonlyMap<string, R>;
  concurrency?: number;
  /** Extra attempts after the first, for errors `isTransient` accepts. */
  retries?: number;
  retryDelayMs?: number;
  isTransient?: (error: unknown) => boolean;
  /** Turn an error that will not be retried into a result, so one bad item does not stop the run. */
  onFailure: (item: I, error: unknown) => R;
  /** Called once per newly finished item, in completion order. Awaited, so a slow store applies back-pressure. */
  onResult?: (item: I, result: R) => Promise<void> | void;
  /** Checked before each item starts; true stops the run after the items in flight. */
  shouldStop?: () => Promise<boolean> | boolean;
  sleep?: (ms: number) => Promise<void>;
};

export type PoolResult<R> = { results: (R | undefined)[]; ran: number; resumed: number; stopped: boolean };

/** Rate limits, server errors, network trouble, and a reply that was not valid JSON for the schema. */
export function isTransientModelError(error: unknown): boolean {
  if (error && typeof error === "object" && (error as { name?: string }).name === "ZodError") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /Model request failed \((408|409|425|429|5\d\d)\)|Model did not return JSON|fetch failed|network|socket|ECONNRESET|ETIMEDOUT|EAI_AGAIN|timed? ?out|aborted/i.test(message);
}

export async function runPool<I extends { id: string }, R>(options: PoolOptions<I, R>): Promise<PoolResult<R>> {
  const { items, run, done, onFailure, onResult, shouldStop } = options;
  const concurrency = Math.max(1, Math.min(32, Math.floor(options.concurrency ?? 4)));
  const retries = Math.max(0, options.retries ?? 2);
  const delay = options.retryDelayMs ?? 1500;
  const transient = options.isTransient ?? isTransientModelError;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const results: (R | undefined)[] = items.map((item) => done?.get(item.id));
  const todo = items.map((_, index) => index).filter((index) => results[index] === undefined);
  const resumed = items.length - todo.length;
  let next = 0;
  let ran = 0;
  let stopped = false;

  const worker = async () => {
    while (!stopped) {
      const index = todo[next++];
      if (index === undefined) return;
      if (await shouldStop?.()) {
        stopped = true;
        return;
      }
      const item = items[index]!;
      let result: R;
      for (let attempt = 0; ; attempt++) {
        try {
          result = await run(item, attempt);
          break;
        } catch (error) {
          if (attempt < retries && transient(error)) {
            await sleep(delay * 2 ** attempt);
            continue;
          }
          result = onFailure(item, error);
          break;
        }
      }
      results[index] = result;
      ran++;
      await onResult?.(item, result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return { results, ran, resumed, stopped };
}
