import { randomUUID } from "node:crypto";
import type { Db } from "../db/pool.js";
import type { Cipher } from "../security/crypto.js";
import { matches, type Rule } from "./rules.js";

export type Folder = "inbox" | "sent" | "drafts" | "archive" | "spam" | "trash";
export type View = Folder | "starred" | "all";

export interface Content {
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
}

export interface Message extends Content {
  id: string;
  folder: Folder;
  isRead: boolean;
  isStarred: boolean;
  labelIds: string[];
  date: string;
}

export interface Changes {
  isRead?: boolean;
  isStarred?: boolean;
  folder?: Folder;
  labelIds?: string[];
}

export interface Query {
  view: View;
  label?: string;
  search?: string;
  page: number;
}

export interface Counts {
  inbox: number;
  starred: number;
  sent: number;
  drafts: number;
  archive: number;
  spam: number;
  trash: number;
  all: number;
}

export const pageSize = 50;

interface Row {
  id: string;
  folder: Folder;
  payload: Buffer;
  is_read: boolean;
  is_starred: boolean;
  date: Date;
  label_ids: string[];
}

const columns = `m.id, m.folder, m.payload, m.is_read, m.is_starred, m.date,
  ARRAY(SELECT ml.label_id::text FROM message_labels ml WHERE ml.message_id = m.id) AS label_ids`;

export const createMessageStore = (db: Db, cipher: Cipher) => {
  const toMessage = (row: Row): Message => ({
    ...cipher.open<Content>(row.payload, row.id),
    id: row.id,
    folder: row.folder,
    isRead: row.is_read,
    isStarred: row.is_starred,
    labelIds: row.label_ids,
    date: row.date.toISOString(),
  });

  const find = async (id: string): Promise<Message | undefined> => {
    const result = await db.query<Row>(`SELECT ${columns} FROM messages m WHERE m.id = $1`, [id]);
    return result.rows[0] && toMessage(result.rows[0]);
  };

  const insert = async (
    content: Content,
    folder: Folder,
    options: { isRead?: boolean; externalId?: string; date?: Date } = {},
  ): Promise<string | undefined> => {
    const id = randomUUID();
    const result = await db.query(
      `INSERT INTO messages (id, folder, payload, is_read, external_id, date)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (external_id) DO NOTHING`,
      [
        id,
        folder,
        cipher.seal(content, id),
        options.isRead ?? true,
        options.externalId ?? null,
        options.date ?? new Date(),
      ],
    );
    return result.rowCount === 1 ? id : undefined;
  };

  const replaceDraft = async (id: string, content: Content): Promise<boolean> => {
    const result = await db.query(
      "UPDATE messages SET payload = $2, date = now() WHERE id = $1 AND folder = 'drafts'",
      [id, cipher.seal(content, id)],
    );
    return result.rowCount === 1;
  };

  const transition = async (id: string, from: Folder, to: Folder): Promise<boolean> => {
    const result = await db.query("UPDATE messages SET folder = $3, date = now() WHERE id = $1 AND folder = $2", [
      id,
      from,
      to,
    ]);
    return result.rowCount === 1;
  };

  const list = async ({ view, label, search, page }: Query): Promise<{ items: Message[]; total: number }> => {
    const conditions: string[] = [];
    const values: unknown[] = [];
    if (view === "starred") {
      conditions.push("m.is_starred AND m.folder NOT IN ('trash', 'spam')");
    } else if (view === "all") {
      conditions.push("m.folder NOT IN ('trash', 'spam')");
    } else {
      values.push(view);
      conditions.push(`m.folder = $${values.length}`);
    }
    if (label) {
      values.push(label);
      conditions.push(
        `EXISTS (SELECT 1 FROM message_labels f WHERE f.message_id = m.id AND f.label_id = $${values.length})`,
      );
    }
    const where = conditions.join(" AND ");
    const select = `SELECT ${columns} FROM messages m WHERE ${where} ORDER BY m.date DESC, m.id`;
    const offset = (page - 1) * pageSize;

    if (search) {
      const needle = search.toLowerCase();
      const result = await db.query<Row>(select, values);
      const matches = result.rows
        .map(toMessage)
        .filter((message) =>
          [message.from, ...message.to, ...message.cc, message.subject, message.body].some((value) =>
            value.toLowerCase().includes(needle),
          ),
        );
      return { items: matches.slice(offset, offset + pageSize), total: matches.length };
    }

    const count = await db.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM messages m WHERE ${where}`,
      values,
    );
    const result = await db.query<Row>(`${select} LIMIT ${pageSize} OFFSET ${offset}`, values);
    return { items: result.rows.map(toMessage), total: count.rows[0]?.total ?? 0 };
  };

  const counts = async (): Promise<Counts> => {
    const result = await db.query<Counts>(
      `SELECT count(*) FILTER (WHERE folder = 'inbox' AND NOT is_read)::int AS inbox,
              count(*) FILTER (WHERE is_starred AND folder NOT IN ('trash', 'spam'))::int AS starred,
              count(*) FILTER (WHERE folder = 'sent')::int AS sent,
              count(*) FILTER (WHERE folder = 'drafts')::int AS drafts,
              count(*) FILTER (WHERE folder = 'archive')::int AS archive,
              count(*) FILTER (WHERE folder = 'spam' AND NOT is_read)::int AS spam,
              count(*) FILTER (WHERE folder = 'trash')::int AS trash,
              count(*) FILTER (WHERE folder NOT IN ('trash', 'spam'))::int AS "all"
       FROM messages`,
    );
    return result.rows[0] as Counts;
  };

  const update = async (id: string, changes: Changes): Promise<void> => {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE messages SET
           is_read = COALESCE($2, is_read),
           is_starred = COALESCE($3, is_starred),
           folder = CASE
             WHEN $4::text IS NULL THEN folder
             WHEN $4 = 'inbox' AND folder = 'trash' AND previous_folder IN ('sent', 'drafts') THEN previous_folder
             ELSE $4 END,
           previous_folder = CASE WHEN $4 = 'trash' AND folder <> 'trash' THEN folder ELSE previous_folder END
         WHERE id = $1`,
        [id, changes.isRead ?? null, changes.isStarred ?? null, changes.folder ?? null],
      );
      if (changes.labelIds) {
        await client.query("DELETE FROM message_labels WHERE message_id = $1", [id]);
        await client.query(
          `INSERT INTO message_labels (message_id, label_id)
           SELECT $1, id FROM labels WHERE id = ANY($2::uuid[])`,
          [id, changes.labelIds],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };

  const remove = async (id: string): Promise<void> => {
    await db.query("DELETE FROM messages WHERE id = $1", [id]);
  };

  const restore = async (id: string): Promise<boolean> => {
    const result = await db.query(
      `UPDATE messages SET
         folder = CASE WHEN previous_folder IS NULL OR previous_folder = 'trash' THEN 'inbox' ELSE previous_folder END,
         previous_folder = NULL
       WHERE id = $1 AND folder = 'trash'`,
      [id],
    );
    return result.rowCount === 1;
  };

  const emptyTrash = async (): Promise<number> => {
    const result = await db.query("DELETE FROM messages WHERE folder = 'trash'");
    return result.rowCount ?? 0;
  };

  const matching = async (rule: Rule): Promise<string[]> => {
    const result = await db.query<{ id: string; payload: Buffer }>(
      "SELECT id, payload FROM messages WHERE folder NOT IN ('sent', 'drafts')",
    );
    return result.rows.filter((row) => matches(rule, cipher.open<Content>(row.payload, row.id))).map((row) => row.id);
  };

  return { find, matching, insert, replaceDraft, transition, list, counts, update, remove, restore, emptyTrash };
};

export type MessageStore = ReturnType<typeof createMessageStore>;
