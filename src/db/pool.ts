import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

export type Db = pg.Pool;

export const createPool = (connectionString: string): Db => new pg.Pool({ connectionString });

export const migrate = async (db: Db): Promise<void> => {
  const directory = new URL("../../migrations/", import.meta.url);
  const files = (await readdir(directory)).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    await db.query(await readFile(new URL(file, directory), "utf8"));
  }
};
