import { Router } from "express";
import { z } from "zod";
import { DbAdapter } from "../db";
import { generateEndpointSecret } from "../crypto";
import { requireAuth } from "../middleware/auth";
import { HttpError } from "../middleware/errorHandler";

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  }, "URL must use http or https");

const createEndpointSchema = z.object({
  url: httpUrlSchema,
  description: z.string().trim().max(500).optional(),
});

const updateEndpointSchema = z
  .object({
    url: httpUrlSchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
    isActive: z.boolean().optional(),
    rotateSecret: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, "Provide at least one field to update");

const uuidSchema = z.string().uuid("Invalid endpoint id");

export interface EndpointRow {
  id: string;
  user_id: string;
  url: string;
  description: string | null;
  secret: string;
  is_active: boolean;
  created_at: string;
}

export function createEndpointsRouter(db: DbAdapter): Router {
  const router = Router();
  router.use(requireAuth);

  router.post("/", async (req, res) => {
    const { url, description } = createEndpointSchema.parse(req.body);
    const secret = generateEndpointSecret();
    const result = await db.query<EndpointRow>(
      `INSERT INTO endpoints (user_id, url, description, secret)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, url, description, secret, is_active, created_at`,
      [req.userId, url, description ?? null, secret],
    );
    res.status(201).json({ endpoint: result.rows[0] });
  });

  router.get("/", async (req, res) => {
    const result = await db.query<EndpointRow>(
      `SELECT id, user_id, url, description, secret, is_active, created_at
       FROM endpoints
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.userId],
    );
    res.json({ endpoints: result.rows });
  });

  router.get("/:id", async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const result = await db.query<EndpointRow>(
      `SELECT id, user_id, url, description, secret, is_active, created_at
       FROM endpoints
       WHERE id = $1 AND user_id = $2`,
      [id, req.userId],
    );
    if (!result.rows[0]) {
      throw new HttpError(404, "Endpoint not found");
    }
    res.json({ endpoint: result.rows[0] });
  });

  router.patch("/:id", async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const body = updateEndpointSchema.parse(req.body);

    const existing = await db.query<EndpointRow>(
      "SELECT id, user_id, url, description, secret, is_active, created_at FROM endpoints WHERE id = $1 AND user_id = $2",
      [id, req.userId],
    );
    const current = existing.rows[0];
    if (!current) {
      throw new HttpError(404, "Endpoint not found");
    }

    const nextUrl = body.url ?? current.url;
    const nextDescription = body.description !== undefined ? body.description : current.description;
    const nextIsActive = body.isActive !== undefined ? body.isActive : current.is_active;
    const nextSecret = body.rotateSecret ? generateEndpointSecret() : current.secret;

    const updated = await db.query<EndpointRow>(
      `UPDATE endpoints
       SET url = $1, description = $2, is_active = $3, secret = $4
       WHERE id = $5 AND user_id = $6
       RETURNING id, user_id, url, description, secret, is_active, created_at`,
      [nextUrl, nextDescription, nextIsActive, nextSecret, id, req.userId],
    );
    res.json({ endpoint: updated.rows[0] });
  });

  router.delete("/:id", async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const result = await db.query<{ id: string }>(
      "DELETE FROM endpoints WHERE id = $1 AND user_id = $2 RETURNING id",
      [id, req.userId],
    );
    if (!result.rows[0]) {
      throw new HttpError(404, "Endpoint not found");
    }
    res.status(204).send();
  });

  return router;
}
