import pg from "pg";

export type Queryable = {
  query<T extends pg.QueryResultRow = any>(text: string, params?: unknown[]): Promise<T[]>;
};

export type Db = Queryable & {
  /** Run fn inside one transaction; rolls back if it throws. */
  tx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export function createDb(connectionString = process.env.DATABASE_URL): Db {
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const pool = new pg.Pool({ connectionString, max: 10 });

  return {
    async query(text, params) {
      return (await pool.query(text, params as any[])).rows;
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn({ query: async (text, params) => (await client.query(text, params as any[])).rows });
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

// One pool per process, surviving hot reloads in development.
const globalForDb = globalThis as unknown as { __appDb?: Db };
export function getDb(): Db {
  return (globalForDb.__appDb ??= createDb());
}
