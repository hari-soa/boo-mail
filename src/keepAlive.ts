import type { Config } from "./config.js";
import type { Db } from "./db/pool.js";

export const createPing = (config: Config, db: Db) => async (): Promise<void> => {
  const url = config.RENDER_EXTERNAL_URL;
  const pings: Promise<unknown>[] = [];
  if (url) pings.push(fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10_000) }));
  if (config.KEEP_ALIVE_DB) pings.push(db.query("SELECT 1"));
  for (const result of await Promise.allSettled(pings)) {
    if (result.status === "rejected") console.error("Keep-alive failed:", (result.reason as Error).message);
  }
};

export const startKeepAlive = (config: Config, db: Db): NodeJS.Timeout | undefined => {
  if (config.KEEP_ALIVE_SECONDS === 0) return undefined;
  return setInterval(createPing(config, db), config.KEEP_ALIVE_SECONDS * 1000);
};
