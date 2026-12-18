import { randomUUID } from "node:crypto";
import type { Db } from "../db/pool.js";
import { matches, type Rule } from "./rules.js";
import type { Content, MessageStore } from "./store.js";

export interface StoredRule extends Rule {
  labelId: string;
}

interface Brand {
  key: string;
  name: string;
  color: string;
  senders: string[];
}

export const brands: Brand[] = [
  { key: "github", name: "GitHub", color: "white", senders: ["github.com"] },
  { key: "vercel", name: "Vercel", color: "graphite", senders: ["vercel.com"] },
  { key: "render", name: "Render", color: "indigo", senders: ["render.com"] },
  { key: "google", name: "Google", color: "blue", senders: ["google.com"] },
  { key: "neon", name: "Neon", color: "green", senders: ["neon.tech", "neon.com"] },
  { key: "postman", name: "Postman", color: "orange", senders: ["postman.com", "getpostman.com"] },
];

export const createLabeler = (db: Db, store: MessageStore) => {
  const rules = async (): Promise<StoredRule[]> => {
    const result = await db.query<{ label_id: string; kind: Rule["kind"]; pattern: string }>(
      "SELECT label_id, kind, pattern FROM label_rules",
    );
    return result.rows.map((row) => ({ labelId: row.label_id, kind: row.kind, pattern: row.pattern }));
  };

  const classify = (known: StoredRule[], content: Content): string[] => [
    ...new Set(known.filter((rule) => matches(rule, content)).map((rule) => rule.labelId)),
  ];

  const attach = async (messageIds: string[], labelId: string): Promise<void> => {
    if (!messageIds.length) return;
    await db.query(
      `INSERT INTO message_labels (message_id, label_id) SELECT unnest($1::uuid[]), $2 ON CONFLICT DO NOTHING`,
      [messageIds, labelId],
    );
  };

  const applyToExisting = async (labelId: string, rule: Rule): Promise<number> => {
    const ids = await store.matching(rule);
    await attach(ids, labelId);
    return ids.length;
  };

  const seedBrands = async (): Promise<void> => {
    for (const brand of brands) {
      const found = await db.query<{ id: string }>("SELECT id FROM labels WHERE system_key = $1", [brand.key]);
      let id = found.rows[0]?.id;
      let fresh = false;
      if (id) {
        await db.query("UPDATE labels SET color = $2 WHERE id = $1", [id, brand.color]);
      } else {
        const adopted = await db.query<{ id: string }>(
          `UPDATE labels SET system_key = $1, color = $2
           WHERE id = (SELECT id FROM labels WHERE parent_id IS NULL AND system_key IS NULL AND lower(name) = lower($3))
           RETURNING id`,
          [brand.key, brand.color, brand.name],
        );
        id = adopted.rows[0]?.id;
        if (!id) {
          id = randomUUID();
          await db.query("INSERT INTO labels (id, name, color, system_key) VALUES ($1, $2, $3, $4)", [
            id,
            brand.name,
            brand.color,
            brand.key,
          ]);
        }
        fresh = true;
      }
      for (const sender of brand.senders) {
        const added = await db.query(
          `INSERT INTO label_rules (id, label_id, kind, pattern, builtin) VALUES ($1, $2, 'sender', $3, true)
           ON CONFLICT DO NOTHING`,
          [randomUUID(), id, sender],
        );
        if (fresh || added.rowCount) await applyToExisting(id, { kind: "sender", pattern: sender });
      }
    }
  };

  return { rules, classify, attach, applyToExisting, seedBrands };
};

export type Labeler = ReturnType<typeof createLabeler>;
