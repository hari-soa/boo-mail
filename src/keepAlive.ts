import type { Config } from "./config.js";

export const createPing = (config: Config) => async (): Promise<void> => {
  const url = config.RENDER_EXTERNAL_URL;
  if (!url) return;
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) console.error("Keep-alive failed:", `status ${response.status}`);
  } catch (error) {
    console.error("Keep-alive failed:", (error as Error).message);
  }
};

export const startKeepAlive = (config: Config): NodeJS.Timeout | undefined => {
  if (config.KEEP_ALIVE_SECONDS === 0) return undefined;
  return setInterval(createPing(config), config.KEEP_ALIVE_SECONDS * 1000);
};
