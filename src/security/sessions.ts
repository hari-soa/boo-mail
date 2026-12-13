import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db/pool.js";

export const idleMinutes = 30;
export const absoluteHours = 12;

export interface Session {
  tokenHash: string;
  csrfToken: string;
}

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

const randomToken = (): string => randomBytes(32).toString("base64url");

const expired = `created_at < now() - interval '${absoluteHours} hours'
  OR last_seen_at < now() - interval '${idleMinutes} minutes'`;

export const createSession = async (db: Db): Promise<{ token: string; csrfToken: string }> => {
  const token = randomToken();
  const csrfToken = randomToken();
  await db.query(`DELETE FROM sessions WHERE ${expired}`);
  await db.query("INSERT INTO sessions (token_hash, csrf_token) VALUES ($1, $2)", [hashToken(token), csrfToken]);
  return { token, csrfToken };
};

export const findSession = async (db: Db, token: string): Promise<Session | undefined> => {
  const result = await db.query<{ token_hash: string; csrf_token: string }>(
    `UPDATE sessions SET last_seen_at = now()
     WHERE token_hash = $1 AND NOT (${expired})
     RETURNING token_hash, csrf_token`,
    [hashToken(token)],
  );
  const row = result.rows[0];
  return row && { tokenHash: row.token_hash, csrfToken: row.csrf_token };
};

export const destroySession = async (db: Db, tokenHash: string): Promise<void> => {
  await db.query("DELETE FROM sessions WHERE token_hash = $1", [tokenHash]);
};
