import { Router } from "express";
import { z } from "zod";
import { DbAdapter } from "../db";
import { hashPassword, signAuthToken, verifyPassword } from "../crypto";
import { requireAuth } from "../middleware/auth";
import { HttpError } from "../middleware/errorHandler";

const credentialsSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: string;
}

export function createAuthRouter(db: DbAdapter): Router {
  const router = Router();

  router.post("/register", async (req, res) => {
    const { email, password } = credentialsSchema.parse(req.body);
    const passwordHash = await hashPassword(password);

    try {
      const result = await db.query<Omit<UserRow, "password_hash">>(
        "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email, created_at",
        [email, passwordHash],
      );
      const user = result.rows[0];
      const token = signAuthToken({ sub: user.id, email: user.email });
      res.status(201).json({ token, user });
    } catch (err) {
      const pgErr = err as { code?: string };
      if (pgErr.code === "23505") {
        throw new HttpError(409, "An account with this email already exists");
      }
      throw err;
    }
  });

  router.post("/login", async (req, res) => {
    const { email, password } = credentialsSchema.parse(req.body);
    const result = await db.query<UserRow>(
      "SELECT id, email, password_hash, created_at FROM users WHERE email = $1",
      [email],
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      throw new HttpError(401, "Invalid email or password");
    }

    const token = signAuthToken({ sub: user.id, email: user.email });
    res.json({
      token,
      user: { id: user.id, email: user.email, created_at: user.created_at },
    });
  });

  router.get("/me", requireAuth, async (req, res) => {
    const result = await db.query<Omit<UserRow, "password_hash">>(
      "SELECT id, email, created_at FROM users WHERE id = $1",
      [req.userId],
    );
    const user = result.rows[0];
    if (!user) {
      throw new HttpError(404, "User not found");
    }
    res.json({ user });
  });

  return router;
}
