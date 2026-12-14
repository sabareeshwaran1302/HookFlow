import { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";
import { config } from "./config";

// A Pool keeps a few database connections open and reuses them.
// Opening a new connection for every request would be slow.
// The pool does not connect until the first query, so importing this file is safe.
export const pool = new Pool({ connectionString: config.databaseUrl });

export interface Queryable {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>>;
}

export interface DbAdapter extends Queryable {
  withTransaction<T>(fn: (client: Queryable) => Promise<T>): Promise<T>;
}

// Always pass user-supplied values in `params` ($1, $2, ...), never by gluing them
// into the SQL text. That is what protects you from SQL injection.
export function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

/** Run `fn` inside a database transaction, committing on success or rolling back on error. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export const defaultDb: DbAdapter = {
  query,
  withTransaction,
};

export async function closeDb(): Promise<void> {
  await pool.end();
}
