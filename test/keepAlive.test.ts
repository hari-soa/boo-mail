import { afterEach, describe, expect, it, vi } from "vitest";
import { createPing, startKeepAlive } from "../src/keepAlive.js";
import { testConfig } from "./context.js";

const url = "https://api.example";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("keep-alive", () => {
  it("pings the server every 14 minutes and never touches the database", async () => {
    const config = await testConfig({ RENDER_EXTERNAL_URL: url });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());
    vi.useFakeTimers();
    const timer = startKeepAlive(config);
    await vi.advanceTimersByTimeAsync(2 * 840_000);
    clearInterval(timer);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenCalledWith(`${url}/api/health`, expect.anything());
  });

  it("waits 14 minutes by default and in the Render blueprint", async () => {
    const { readFile } = await import("node:fs/promises");
    expect((await testConfig()).KEEP_ALIVE_SECONDS).toBe(840);
    const blueprint = await readFile(new URL("../render.yaml", import.meta.url), "utf8");
    expect(blueprint).toMatch(/KEEP_ALIVE_SECONDS, value: "840"/);
    expect(blueprint).not.toContain("KEEP_ALIVE_DB");
  });

  it("does nothing when the public address is unknown", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await createPing(await testConfig())();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("survives a failed ping and reports an unhealthy answer", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const config = await testConfig({ RENDER_EXTERNAL_URL: url });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("down"));
    await createPing(config)();
    expect(log).toHaveBeenCalledWith("Keep-alive failed:", "down");
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await createPing(config)();
    expect(log).toHaveBeenCalledWith("Keep-alive failed:", "status 503");
  });

  it("can be turned off", async () => {
    expect(startKeepAlive(await testConfig({ KEEP_ALIVE_SECONDS: "0" }))).toBeUndefined();
  });
});
