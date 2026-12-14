import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";

const DEFAULT_DIR = path.join(__dirname, "..", "migrations");

// Applies every .sql file in `dir` that has not been applied yet, in filename order.
// Applied files are remembered in the schema_migrations table, so running this
// twice is safe: the second run does nothing.
export async function runMigrations(pool: Pool, dir: string = DEFAULT_DIR): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  const done = new Set(
    (await pool.query<{ filename: string }>("SELECT filename FROM schema_migrations")).rows.map((r) => r.filename),
  );
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const applied: string[] = [];

  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const client = await pool.connect();
    try {
      // One transaction per file: either the whole file is applied, or nothing is.
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
      await client.query("COMMIT");
      applied.push(file);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    } finally {
      client.release();
    }
  }
  return applied;
}

// Runs only when you start this file directly: `npm run migrate`
if (require.main === module) {
  import("./db")
    .then(async ({ pool, closeDb }) => {
      try {
        const applied = await runMigrations(pool);
        console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is already up to date.");
      } finally {
        await closeDb();
      }
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
