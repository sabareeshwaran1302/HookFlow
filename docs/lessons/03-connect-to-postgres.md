# Lesson 03: Connect to PostgreSQL

Goal: install PostgreSQL, create the five tables with one command, and prove the API can reach the database.

## 1. Ideas you need first

**Connection string.** One line that tells a program where the database is and how to log in:

```
postgres://postgres:YOUR_PASSWORD@localhost:5432/hookflow
 ^^^^^^^^   ^^^^^^^^ ^^^^^^^^^^^^^ ^^^^^^^^^ ^^^^ ^^^^^^^^
 protocol   user     password      host      port database name
```

It lives in `.env`, never in the code, and `.env` is in `.gitignore` so it never reaches GitHub.

**Connection pool** (`src/db.ts`). Opening a database connection is slow. A pool opens a few and reuses them for every request.

**Parameterized queries.** Look at this line in `db.ts`'s comment and in `migrate.ts`:

```ts
query("SELECT * FROM users WHERE email = $1", [email]);   // safe
query("SELECT * FROM users WHERE email = '" + email + "'"); // NEVER do this
```

If a user types `' OR '1'='1` as their email, the second version lets them rewrite your SQL. This attack is called **SQL injection**. With `$1`, the database treats the value as plain data, never as SQL.

**Migrations** (`src/migrate.ts`). Instead of typing SQL into a database by hand, you keep numbered SQL files (`001_init.sql`) and a script that applies the ones not yet applied. A `schema_migrations` table remembers which ones ran. Anyone who clones your repo gets the same database with one command. Each file runs inside a **transaction**: if any statement fails, everything is rolled back, so you never end up with half a schema.

## 2. What changed in the code

| File | What it does |
|---|---|
| `src/db.ts` | Creates the pool and exports a `query()` helper |
| `src/migrate.ts` | Applies new `.sql` files in order, remembers them |
| `src/app.ts` | New `GET /health/db` route: `{"database":"ok"}` or HTTP 503 |
| `tests/migrate.test.ts` | Checks tables are created, re-running does nothing, duplicate keys are rejected |
| `package.json` | New `npm run migrate` script and the `pg` library |

## 3. Steps (Windows)

### A. Install PostgreSQL
1. Download the installer from **postgresql.org/download/windows** (the "Download the installer" link).
2. Run it and keep every default (components, port **5432**).
3. When it asks for a **password for the superuser `postgres`**, choose something simple like `hookflow123` and **write it down**. Avoid symbols such as `@`, `#` and `/` because they break connection strings.
4. Finish the installer. You can untick "Stack Builder" at the end.

### B. Create the database
1. Press the Windows key and open **SQL Shell (psql)**.
2. Press Enter four times to accept Server, Database, Port and Username. Type your password when asked (nothing shows as you type; that is normal).
3. Type these and press Enter after each:
```sql
CREATE DATABASE hookflow;
\c hookflow
```
Keep this window open; you'll use it in step F.

### C. Add the new code
Extract `lesson03-files.zip` into the folder that contains `backend` (choose **Replace** if Windows asks), then in VS Code's terminal:
```powershell
cd backend
npm install
copy .env.example .env
```
Open `.env`, delete the lines you don't need and keep **one** `DATABASE_URL` line with your real password:
```
DATABASE_URL=postgres://postgres:hookflow123@localhost:5432/hookflow
```

### D. Create the tables
```powershell
npm run migrate
```
Expected output: `Applied: 001_init.sql`. Run it again: `Database is already up to date.`

### E. Check the API reaches the database
```powershell
npm run dev
```
Open `http://localhost:3000/health/db`. You should see `{"database":"ok"}`. Stop the server with Ctrl + C.

### F. Look at your tables
In the psql window from step B:
```sql
\dt
SELECT * FROM schema_migrations;
```
You should see `users`, `endpoints`, `events`, `deliveries`, `delivery_attempts` and `schema_migrations`.

## 4. If something goes wrong

| Message | Meaning and fix |
|---|---|
| `password authentication failed` | The password in `.env` does not match the one you set in the installer |
| `database "hookflow" does not exist` | Redo step B and create the database |
| `ECONNREFUSED 127.0.0.1:5432` | PostgreSQL is not running. Open **Services** in Windows, find `postgresql-x64-...` and start it |
| `/health/db` shows `unreachable` | Same causes as above; the server console prints the exact reason |

If the installer gives you trouble, a free cloud database (for example Neon) works with the same code. Paste its connection string as `DATABASE_URL`.

## 5. Exercises

1. Run `npm run migrate` twice. Why does the second run do nothing?
2. In psql, run `SELECT * FROM users;`. Why is it empty?
3. Insert a user by hand: `INSERT INTO users(email, password_hash) VALUES ('me@test.com','x');` then insert the same email again. What error do you get, and which line of `001_init.sql` caused it?
4. Stop the PostgreSQL service and reload `/health/db`. What do you see, and why is it better than a crash?

## 6. Interview questions this lesson prepares you for

- What is SQL injection and how do parameterized queries prevent it?
- Why use a connection pool?
- What is a database migration, and why run each one in a transaction?
- Why is `.env` not committed to Git?
