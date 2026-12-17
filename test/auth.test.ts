import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import type { Db } from "../src/db/pool.js";
import { hashPassword } from "../src/security/password.js";
import { currentStep, encodeBase32, totpAt } from "../src/security/totp.js";
import { appWith, email, freshDb, login, origin, password, testConfig } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

const attempt = (app: Parameters<typeof request>[0], body: object) =>
  request(app).post("/api/auth/login").set("Origin", origin).send(body);

describe("authentication", () => {
  it("rejects anonymous access to protected routes", async () => {
    const app = await appWith(db);
    await request(app).get("/api/messages").expect(401);
    await request(app).get("/API/Messages").expect(401);
  });

  it("logs in with a hardened cookie and logs out", async () => {
    const app = await appWith(db);
    const response = await attempt(app, { email, password }).expect(200);
    expect(response.headers["set-cookie"]?.[0]).toMatch(/HttpOnly.*SameSite=Strict/);
    const { agent, headers } = await login(app);
    await agent.post("/api/auth/logout").set(headers).expect(204);
    const session = await agent.get("/api/auth/session").expect(200);
    expect(session.body.authenticated).toBe(false);
  });

  it("answers the same way for a wrong email and a wrong password", async () => {
    const app = await appWith(db);
    const first = await attempt(app, { email, password: "wrong" }).expect(401);
    const second = await attempt(app, { email: "other@boomail.test", password }).expect(401);
    expect(first.body).toEqual(second.body);
  });

  it("locks out after repeated failures, even with the right password", async () => {
    const app = await appWith(db);
    for (let i = 0; i < 5; i += 1) await attempt(app, { email, password: "wrong" }).expect(401);
    await attempt(app, { email, password }).expect(429);
  });

  it("does not let one address use up the global allowance", async () => {
    const app = await appWith(db);
    for (let i = 0; i < 40; i += 1) await attempt(app, { email, password: "wrong" });
    const result = await db.query<{ total: number }>("SELECT count(*)::int AS total FROM login_attempts");
    expect(result.rows[0]?.total).toBe(5);
  });

  it("refuses foreign origins and missing CSRF tokens", async () => {
    const app = await appWith(db);
    await request(app).post("/api/auth/login").set("Origin", "https://evil.test").send({ email, password }).expect(403);
    await request(app).post("/api/auth/login").send({ email, password }).expect(403);
    const { agent } = await login(app);
    await agent.post("/api/auth/logout").set("Origin", origin).expect(403);
  });

  it("expires idle sessions", async () => {
    const app = await appWith(db);
    const { agent } = await login(app);
    await db.query("UPDATE sessions SET last_seen_at = now() - interval '31 minutes'");
    const session = await agent.get("/api/auth/session").expect(200);
    expect(session.body.authenticated).toBe(false);
  });

  it("requires a one-time code that cannot be replayed", async () => {
    const secret = encodeBase32(Buffer.from("12345678901234567890"));
    const app = await appWith(db, { TOTP_SECRET: secret });
    const first = await attempt(app, { email, password }).expect(200);
    expect(first.body).toEqual({ authenticated: false, totpRequired: true, codeRequired: true });
    expect(first.headers["set-cookie"]).toBeUndefined();
    const code = totpAt(secret, currentStep());
    await attempt(app, { email, password, code }).expect(200);
    await attempt(app, { email, password, code }).expect(401);
  });

  it("asks for the code once per device, and again after a password change", async () => {
    const secret = encodeBase32(Buffer.from("12345678901234567890"));
    const app = await appWith(db, { TOTP_SECRET: secret });
    const agent = request.agent(app);
    const credentials = { email, password };
    const send = (body: object) => agent.post("/api/auth/login").set("Origin", origin).send(body);

    const response = await send({ ...credentials, code: totpAt(secret, currentStep()) }).expect(200);
    const again = await send(credentials).expect(200);
    expect(again.body.authenticated).toBe(true);

    const cookies = response.headers["set-cookie"] as unknown as string[];
    const device = cookies.find((value) => value.startsWith("boomail_device="))?.split(";")[0] as string;
    const changed = await appWith(db, { TOTP_SECRET: secret, LOGIN_PASSWORD_HASH: await hashPassword(password) });
    const afterChange = await attempt(changed, credentials).set("Cookie", device).expect(200);
    expect(afterChange.body.codeRequired).toBe(true);
    const forged = await attempt(app, credentials).set("Cookie", "boomail_device=abc.def").expect(200);
    expect(forged.body.codeRequired).toBe(true);
  });

  it("matches the RFC 6238 reference vector", () => {
    expect(totpAt(encodeBase32(Buffer.from("12345678901234567890")), 1)).toBe("287082");
  });

  it("sends security headers", async () => {
    const response = await request(await appWith(db)).get("/api/health").expect(200);
    expect(response.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("refuses an unsafe production configuration", async () => {
    const base = await testConfig();
    expect(() => loadConfig({ ...base, DB_SSL: "true", KEEP_ALIVE_DB: "true", PUSH_PREVIEW: "false", NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toThrow(/TOTP_SECRET/);
  });
});
