import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import type { DatabaseSettings } from "./settings.js";

export type Db = pg.Pool;

export const createPool = (settings: DatabaseSettings): Db => {
  const pool = new pg.Pool({
    host: settings.DB_HOST,
    port: settings.DB_PORT,
    database: settings.DB_NAME,
    user: settings.DB_USER,
    password: settings.DB_PASSWORD,
    ssl: settings.DB_SSL ? { rejectUnauthorized: true } : undefined,
  });
  pool.on("error", (error) => console.error("Database connection lost:", error.message));
  return pool;
};

export const migrate = async (db: Db): Promise<void> => {
  const directory = new URL("../../migrations/", import.meta.url);
  const files = (await readdir(directory)).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    await db.query(await readFile(new URL(file, directory), "utf8"));
  }
};
