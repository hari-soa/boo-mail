import type { Db } from "../db/pool.js";

export const windowMinutes = 15;
export const maxPerIp = 5;
export const maxGlobal = 30;

export const registerAttempt = async (db: Db, ip: string): Promise<boolean> => {
  await db.query(`DELETE FROM login_attempts WHERE attempted_at < now() - interval '${windowMinutes} minutes'`);
  const inserted = await db.query<{ id: string }>("INSERT INTO login_attempts (ip) VALUES ($1) RETURNING id", [ip]);
  const result = await db.query<{ by_ip: number; total: number }>(
    "SELECT count(*) FILTER (WHERE ip = $1)::int AS by_ip, count(*)::int AS total FROM login_attempts",
    [ip],
  );
  const counts = result.rows[0];
  if (counts === undefined) return false;
  if (counts.by_ip > maxPerIp) {
    await db.query("DELETE FROM login_attempts WHERE id = $1", [inserted.rows[0]?.id]);
    return false;
  }
  return counts.total <= maxGlobal;
};

export const clearAttempts = async (db: Db, ip: string): Promise<void> => {
  await db.query("DELETE FROM login_attempts WHERE ip = $1", [ip]);
};
