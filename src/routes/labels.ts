import { randomUUID } from "node:crypto";
import { Router } from "express";
import type { Db } from "../db/pool.js";
import { HttpError } from "../errors.js";
import type { Labeler } from "../mail/labeler.js";
import { cleanPattern, type RuleKind } from "../mail/rules.js";

interface Changes {
  name?: string;
  color?: string;
  parentId?: string | null;
  visible?: boolean;
}

const select = `SELECT l.id, l.name, l.color, l.parent_id AS "parentId", l.visible, (l.system_key IS NOT NULL) AS system,
  COALESCE((SELECT json_agg(json_build_object('id', r.id, 'kind', r.kind, 'pattern', r.pattern, 'builtin', r.builtin)
    ORDER BY r.builtin DESC, r.pattern) FROM label_rules r WHERE r.label_id = l.id), '[]'::json) AS rules,
  (SELECT count(*)::int FROM message_labels ml JOIN messages m ON m.id = ml.message_id
    WHERE ml.label_id = l.id AND NOT m.is_read AND m.folder NOT IN ('trash', 'spam')) AS unread
  FROM labels l`;

const explain = (error: unknown): never => {
  const { code } = error as { code?: string };
  if (code === "23505") throw new HttpError(409, "This label already exists");
  if (code === "23503") throw new HttpError(404, "Parent label not found");
  throw error;
};

const cleanName = (name: string): string => {
  const trimmed = name.trim();
  if (!trimmed) throw new HttpError(400, "A label needs a name");
  return trimmed;
};

export const labelRoutes = (db: Db, labeler: Labeler): Router => {
  const router = Router();

  const load = async (id: string) => {
    const result = await db.query(`${select} WHERE l.id = $1`, [id]);
    if (!result.rows[0]) throw new HttpError(404, "Label not found");
    return result.rows[0];
  };

  const isInside = async (candidate: string, id: string): Promise<boolean> => {
    const result = await db.query(
      `WITH RECURSIVE branch AS (
         SELECT id FROM labels WHERE id = $1
         UNION SELECT l.id FROM labels l JOIN branch b ON l.parent_id = b.id
       ) SELECT 1 FROM branch WHERE id = $2`,
      [id, candidate],
    );
    return Boolean(result.rowCount);
  };

  router.get("/", async (_request, response) => {
    const result = await db.query(`${select} ORDER BY lower(l.name)`);
    response.json(result.rows);
  });

  router.post("/", async (request, response) => {
    const { name, color, parentId = null } = request.body as Changes;
    const id = randomUUID();
    await db
      .query("INSERT INTO labels (id, name, color, parent_id) VALUES ($1, $2, $3, $4)", [
        id,
        cleanName(name as string),
        color,
        parentId,
      ])
      .catch(explain);
    response.status(201).json(await load(id));
  });

  router.patch("/:id", async (request, response) => {
    const id = request.params.id as string;
    const { name, color, parentId, visible } = request.body as Changes;
    const current = await load(id);
    if (current.system && (name !== undefined || color !== undefined || parentId !== undefined)) {
      throw new HttpError(400, "A fixed label keeps its name, color and place, you can only hide it");
    }
    if (parentId && (await isInside(parentId, id))) {
      throw new HttpError(400, "A label cannot be nested inside itself");
    }
    await db
      .query(
        `UPDATE labels SET
           name = COALESCE($2, name),
           color = COALESCE($3, color),
           parent_id = CASE WHEN $4 THEN $5::uuid ELSE parent_id END,
           visible = COALESCE($6, visible)
         WHERE id = $1`,
        [
          id,
          name === undefined ? null : cleanName(name),
          color ?? null,
          parentId !== undefined,
          parentId ?? null,
          visible ?? null,
        ],
      )
      .catch(explain);
    response.json(await load(id));
  });

  router.post("/:id/rules", async (request, response) => {
    const id = request.params.id as string;
    const { kind, pattern } = request.body as { kind: RuleKind; pattern: string };
    await load(id);
    const clean = cleanPattern(kind, pattern);
    const ruleId = randomUUID();
    const added = await db.query(
      "INSERT INTO label_rules (id, label_id, kind, pattern) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
      [ruleId, id, kind, clean],
    );
    if (!added.rowCount) throw new HttpError(409, "This rule already exists");
    const applied = await labeler.applyToExisting(id, { kind, pattern: clean });
    response.status(201).json({ id: ruleId, kind, pattern: clean, builtin: false, applied });
  });

  router.delete("/:id/rules/:ruleId", async (request, response) => {
    const result = await db.query("DELETE FROM label_rules WHERE id = $1 AND label_id = $2 AND NOT builtin", [
      request.params.ruleId,
      request.params.id,
    ]);
    if (!result.rowCount) throw new HttpError(404, "Rule not found");
    response.status(204).end();
  });

  router.delete("/:id", async (request, response) => {
    if ((await load(request.params.id as string)).system) {
      throw new HttpError(400, "A fixed label cannot be deleted, hide it instead");
    }
    const result = await db.query("DELETE FROM labels WHERE id = $1", [request.params.id]);
    if (!result.rowCount) throw new HttpError(404, "Label not found");
    response.status(204).end();
  });

  return router;
};
