# Lesson 02: Database design

Goal: understand what a database is and why HookFlow needs exactly five tables. No installation is needed yet; this lesson is about thinking, plus one SQL file.

## 1. What is a database, and why not just use variables?

Variables in your program disappear when the program stops. A database keeps data on disk, lets many programs read and write at once, and answers questions quickly ("show all failed deliveries for this user"). PostgreSQL is a *relational* database: data lives in **tables**.

- A **table** is like an Excel sheet with a fixed set of columns.
- A **row** is one record (one user, one event).
- A **column** is one field (email, created_at).
- A **primary key (PK)** is a column whose value is unique for each row. It is the row's ID. We use UUIDs, which are long random IDs such as `3f2b...`, so nobody can guess the next one.
- A **foreign key (FK)** is a column that points to another table's primary key. `endpoints.user_id` points to `users.id`, meaning "this endpoint belongs to that user".
- **JSONB** is a column type that stores a JSON document. We use it for event payloads because every sender's data looks different.

## 2. The five tables

```
users 1 ──< endpoints
  │              │
  └──< events    │
          │      │
          └──< deliveries >──┘
                  │
                  └──< delivery_attempts
```

`1 ──<` means "one to many": one user has many endpoints.

| Table | One row is... | Example |
|---|---|---|
| `users` | a developer who uses HookFlow | sabari@example.com |
| `endpoints` | a URL that wants to receive events | https://shop.example/hooks |
| `events` | something that happened in the sender's app | payment.succeeded, amount 499 |
| `deliveries` | one event going to one endpoint | event 7 → endpoint B, status retrying |
| `delivery_attempts` | one try at a delivery | attempt 2 → got 503 after 230 ms |

## 3. The important design question: why a separate `deliveries` table?

Imagine one event, "payment.succeeded", and three endpoints registered: the email app, the accounts app and the course app.

- The email app might answer instantly.
- The accounts app might be down and need 5 retries.
- The course app might reject the request.

Each of those three has its **own status and its own retry count**. If we stored status on the event, we could only say "the event is delivered" or "failed", never "delivered to two of three". So the event stays one row, and each endpoint gets its own delivery row. This "one-to-many in the middle" is a classic interview topic.

## 4. How the database prevents bugs for us

Look in `backend/migrations/001_init.sql` for these:

- `UNIQUE (user_id, idempotency_key)` on `events`: if the sender posts the same event twice, the second insert fails. **Duplicate prevention is enforced by the database itself**, so even two requests arriving at the same instant cannot both succeed.
- `UNIQUE (event_id, endpoint_id)` on `deliveries`: an event can't be queued twice for the same endpoint.
- `CHECK (status IN (...))`: a delivery's status can only be one of four values, so a typo can't corrupt the data.
- `ON DELETE CASCADE`: deleting a user also deletes their endpoints, events and history, with no orphans left behind.
- `CREATE INDEX ...`: an index is like the index of a book. `idx_deliveries_due` lets the worker find "deliveries that are due for retry" without reading every row.

## 5. Read this SQL

```sql
-- all deliveries with their event type and URL
SELECT ev.type, ep.url, de.status
FROM deliveries de
JOIN events ev    ON ev.id = de.event_id
JOIN endpoints ep ON ep.id = de.endpoint_id;
```

A `JOIN` glues rows from two tables together using the foreign key. Read it as: "for each delivery, look up its event and its endpoint, and show me these three columns."

## 6. Exercises (pen and paper, no code)

1. Draw the five tables as boxes and add the arrows for each foreign key. Check your drawing against the diagram above.
2. A user registers two endpoints and sends one event. How many rows are created in `events`? In `deliveries`?
3. The receiver answers 503 twice and then 200. How many rows are created in `delivery_attempts`? What is the final `status` of the delivery?
4. Why is the secret stored on `endpoints` and not on `users`?
5. Write the SQL (in your own words first, then try it) to list every `dead` delivery for one user.

## 7. Interview questions this lesson prepares you for

- What is the difference between a primary key and a foreign key?
- Why did you separate events and deliveries?
- How do you prevent duplicate events? Why is a unique constraint better than checking in code first?
- What is an index, and what is the cost of adding too many?

## Next: Lesson 03

We install PostgreSQL, run this migration for real, and connect the Node.js API to the database.
