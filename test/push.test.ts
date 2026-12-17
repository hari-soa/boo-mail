import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db/pool.js";
import type { MailSource } from "../src/mail/imap.js";
import { appWith, freshDb, login } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

const subscription = {
  endpoint: "https://web.push.apple.com/device",
  keys: { p256dh: "a".repeat(87), auth: "b".repeat(22) },
};
const keys = { VAPID_PUBLIC_KEY: "public", VAPID_PRIVATE_KEY: "private" };

const source: MailSource = async (_cursors, handle) => {
  await handle("inbox", 1, { uid: 1, source: Buffer.from("From: a@gmail.com\r\nSubject: hello\r\n\r\nbody") });
  await handle("junk", 1, { uid: 2, source: Buffer.from("From: b@spam.com\r\nSubject: win\r\n\r\nbody") });
};

describe("notifications", () => {
  it("announces new inbox mail once, even after sign out, without content", async () => {
    const delivery = vi.fn().mockResolvedValue(undefined);
    const app = await appWith(db, keys, { source, delivery });
    const { agent, headers } = await login(app);
    await agent.post("/api/push/subscribe").set(headers).send(subscription).expect(204);
    await agent.post("/api/auth/logout").set(headers).expect(204);
    const sync = app.locals.sync as { run: () => Promise<number> };
    await sync.run();
    await sync.run();
    expect(delivery).toHaveBeenCalledTimes(1);
    expect(delivery).toHaveBeenCalledWith(subscription, JSON.stringify({ title: "BooMail", body: "New message" }));
  });

  it("shows a preview when asked and forgets expired devices", async () => {
    const delivery = vi.fn().mockRejectedValue({ statusCode: 410 });
    const app = await appWith(db, { ...keys, PUSH_PREVIEW: "true" }, { source, delivery });
    const { agent, headers } = await login(app);
    await agent.post("/api/push/subscribe").set(headers).send(subscription).expect(204);
    await agent.post("/api/sync").set(headers).expect(200);
    expect(delivery.mock.calls[0]?.[1]).toContain("hello");
    expect((await db.query("SELECT * FROM push_subscriptions")).rowCount).toBe(0);
  });

  it("requires a session and a real push service", async () => {
    const app = await appWith(db, keys, { delivery: vi.fn() });
    const { agent, headers } = await login(app);
    for (const endpoint of ["http://web.push.apple.com/x", "https://evil.example/x", "https://127.0.0.1/x"]) {
      await agent.post("/api/push/subscribe").set(headers).send({ ...subscription, endpoint }).expect(400);
    }
    await agent.post("/api/auth/logout").set(headers).expect(204);
    await agent.get("/api/push").expect(401);
  });
});
