import { afterEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db/pool.js";
import { createPing, startKeepAlive } from "../src/keepAlive.js";
import { testConfig } from "./context.js";

const url = "https://api.example";
const fakeDb = () => {
  const query = vi.fn().mockResolvedValue({});
  return { query, db: { query } as unknown as Db };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("keep-alive", () => {
  it("pings the server and the database every 14 seconds", async () => {
    const config = await testConfig({ RENDER_EXTERNAL_URL: url });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    const { query, db } = fakeDb();
    vi.useFakeTimers();
    const timer = startKeepAlive(config, db);
    await vi.advanceTimersByTimeAsync(28_000);
    clearInterval(timer);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenCalledWith(`${url}/api/health`, expect.anything());
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("can leave the database asleep", async () => {
    const { query, db } = fakeDb();
    await createPing(await testConfig({ KEEP_ALIVE_DB: "false" }), db)();
    expect(query).not.toHaveBeenCalled();
  });

  it("survives a failed ping", async () => {
    const { query, db } = fakeDb();
    query.mockRejectedValue(new Error("down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await createPing(await testConfig(), db)();
    expect(log).toHaveBeenCalledWith("Keep-alive failed:", "down");
  });

  it("can be turned off", async () => {
    expect(startKeepAlive(await testConfig({ KEEP_ALIVE_SECONDS: "0" }), fakeDb().db)).toBeUndefined();
  });
});
