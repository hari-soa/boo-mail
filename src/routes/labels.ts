import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { Db } from "../db/pool.js";
import { HttpError } from "../errors.js";

export const labelRoutes = (db: Db): Router => {
  const router = Router();

  router.get("/", async (_request, response) => {
    const result = await db.query("SELECT id, name, color FROM labels ORDER BY lower(name)");
    response.json(result.rows);
  });

  router.post("/", async (request, response) => {
    const { name, color } = request.body as { name: string; color: string };
    const result = await db.query(
      "INSERT INTO labels (id, name, color) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING RETURNING id, name, color",
      [randomUUID(), name.trim(), color],
    );
    if (!result.rows[0]) throw new HttpError(409, "This label already exists");
    response.status(201).json(result.rows[0]);
  });

  router.delete("/:id", async (request, response) => {
    const result = await db.query("DELETE FROM labels WHERE id = $1", [request.params.id]);
    if (!result.rowCount) throw new HttpError(404, "Label not found");
    response.status(204).end();
  });

  return router;
};
