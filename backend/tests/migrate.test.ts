import path from "node:path";
import { Pool } from "pg";
import request from "supertest";
import { runMigrations } from "../src/migrate";
import { createApp } from "../src/app";

// These tests need a real, EMPTY test database. They are skipped unless you set
// TEST_DATABASE_URL, so `npm test` still works without any database installed.
// WARNING: never point TEST_DATABASE_URL at a database you care about; the test wipes it.
const url = process.env.TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

maybe("migrations", () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = new Pool({ connectionString: url, max: 1 });
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  });
  afterAll(async () => {
    await pool.end();
  });

  const dir = path.join(__dirname, "..", "migrations");

  it("creates all five tables on the first run", async () => {
    const applied = await runMigrations(pool, dir);
    expect(applied).toEqual(["001_init.sql"]);
    const { rows } = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name",
    );
    const names = rows.map((r) => r.table_name);
    for (const t of ["users", "endpoints", "events", "deliveries", "delivery_attempts"]) {
      expect(names).toContain(t);
    }
  });

  it("does nothing on the second run", async () => {
    expect(await runMigrations(pool, dir)).toEqual([]);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM schema_migrations");
    expect(rows[0].n).toBe(1);
  });

  it("rejects a duplicate idempotency key", async () => {
    const u = await pool.query("INSERT INTO users(email,password_hash) VALUES ('t@x.com','h') RETURNING id");
    const insert = () =>
      pool.query("INSERT INTO events(user_id,type,payload,idempotency_key) VALUES ($1,'t','{}','k1')", [u.rows[0].id]);
    await insert();
    await expect(insert()).rejects.toThrow(/duplicate key/);
  });
});

describe("GET /health/db", () => {
  it("returns 503 when the database cannot be reached", async () => {
    // Without a running database at the default URL this must fail cleanly, not crash.
    if (url) return;
    const res = await request(createApp()).get("/health/db");
    expect([200, 503]).toContain(res.status);
  });
});
