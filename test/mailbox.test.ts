import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db/pool.js";
import type { MailSource } from "../src/mail/imap.js";
import { appWith, email, freshDb, login } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

const note = { to: [email], subject: "Secret plan", body: "Meet at midnight", draft: false };

describe("mailbox", () => {
  it("delivers a note to self and stores it encrypted", async () => {
    const { agent, headers } = await login(await appWith(db));
    await agent.post("/api/messages").set(headers).send(note).expect(201);
    const inbox = await agent.get("/api/messages?folder=inbox").expect(200);
    expect(inbox.body.items[0]).toMatchObject({ subject: "Secret plan", isRead: false });
    const counts = await agent.get("/api/messages/counts").expect(200);
    expect(counts.body.inbox).toBe(1);
    expect(counts.body).toEqual({ inbox: 1, starred: 0, sent: 1, drafts: 0, archive: 0, spam: 0, trash: 0, all: 2 });
    const stored = await db.query<{ payload: Buffer }>("SELECT payload FROM messages");
    for (const row of stored.rows) expect(row.payload.toString("latin1")).not.toContain("midnight");
  });

  it("keeps drafts until they are sent exactly once", async () => {
    const sender = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(undefined);
    const { agent, headers } = await login(await appWith(db, {}, { sender }));
    const draft = { ...note, to: ["friend@example.com"], draft: true };
    const created = await agent.post("/api/messages").set(headers).send(draft).expect(201);
    const url = `/api/messages/${created.body.id}`;
    await agent.put(url).set(headers).send({ ...draft, draft: false }).expect(502);
    expect((await agent.get(url)).body.folder).toBe("drafts");
    await agent.put(url).set(headers).send({ ...draft, draft: false }).expect(200);
    await agent.put(url).set(headers).send({ ...draft, draft: false }).expect(404);
    expect(sender).toHaveBeenCalledTimes(2);
  });

  it("validates recipients and refuses external mail without SMTP", async () => {
    const { agent, headers } = await login(await appWith(db));
    await agent.post("/api/messages").set(headers).send({ ...note, to: [] }).expect(400);
    await agent.post("/api/messages").set(headers).send({ ...note, to: ["nope"] }).expect(400);
    await agent.post("/api/messages").set(headers).send({ ...note, to: ["a@example.com"] }).expect(503);
    await agent.post("/api/messages").set(headers).send({ subject: "x" }).expect(400);
  });

  it("stars, labels, searches and trashes messages", async () => {
    const { agent, headers } = await login(await appWith(db));
    const sent = await agent.post("/api/messages").set(headers).send(note).expect(201);
    const label = await agent.post("/api/labels").set(headers).send({ name: "Work", color: "army" }).expect(201);
    await agent.post("/api/labels").set(headers).send({ name: "Work", color: "indigo" }).expect(409);
    await agent.post("/api/labels").set(headers).send({ name: "Bad", color: "pink" }).expect(400);
    const url = `/api/messages/${sent.body.id}`;
    await agent.patch(url).set(headers).send({ isStarred: true, labelIds: [label.body.id] }).expect(200);
    expect((await agent.get("/api/messages?folder=starred")).body.total).toBe(1);
    expect((await agent.get(`/api/messages?folder=all&label=${label.body.id}`)).body.total).toBe(1);
    expect((await agent.get("/api/messages?folder=sent&q=midnight")).body.total).toBe(1);
    expect((await agent.get("/api/messages?folder=sent&q=absent&page=2")).body.total).toBe(0);
    await agent.delete(url).set(headers).expect(204);
    await agent.patch(url).set(headers).send({ folder: "inbox" }).expect(200);
    expect((await agent.get(url)).body.folder).toBe("sent");
    await agent.delete(url).set(headers).expect(204);
    await agent.delete(url).set(headers).expect(204);
    await agent.get(url).expect(404);
    await agent.delete(`/api/labels/${label.body.id}`).set(headers).expect(204);
  });

  it("restores deleted messages to the folder they came from and empties the trash", async () => {
    const { agent, headers } = await login(await appWith(db));
    const first = await agent.post("/api/messages").set(headers).send(note).expect(201);
    const second = await agent.post("/api/messages").set(headers).send({ ...note, subject: "Other" }).expect(201);
    const archived = await agent.patch(`/api/messages/${first.body.id}`).set(headers).send({ folder: "archive" }).expect(200);
    await agent.delete(`/api/messages/${archived.body.id}`).set(headers).expect(204);
    await agent.delete(`/api/messages/${second.body.id}`).set(headers).expect(204);
    expect((await agent.get("/api/messages?folder=trash")).body.total).toBe(2);
    const restored = await agent.post(`/api/messages/${first.body.id}/restore`).set(headers).expect(200);
    expect(restored.body.folder).toBe("archive");
    await agent.post(`/api/messages/${first.body.id}/restore`).set(headers).expect(400);
    await agent.post("/api/messages/00000000-0000-4000-8000-000000000000/restore").set(headers).expect(404);
    expect((await agent.delete("/api/trash").set(headers).expect(200)).body).toEqual({ deleted: 1 });
    expect((await agent.get("/api/messages?folder=trash")).body.total).toBe(0);
    expect((await agent.get("/api/messages?folder=archive")).body.total).toBe(1);
  });

  it("counts starred, archived and trashed messages", async () => {
    const { agent, headers } = await login(await appWith(db));
    const ids: string[] = [];
    for (const subject of ["a", "b", "c"]) {
      ids.push((await agent.post("/api/messages").set(headers).send({ ...note, subject }).expect(201)).body.id);
    }
    await agent.patch(`/api/messages/${ids[0]}`).set(headers).send({ isStarred: true, folder: "archive" }).expect(200);
    await agent.delete(`/api/messages/${ids[1]}`).set(headers).expect(204);
    const counts = (await agent.get("/api/messages/counts").expect(200)).body;
    expect(counts).toEqual({ inbox: 3, starred: 1, sent: 1, drafts: 0, archive: 1, spam: 0, trash: 1, all: 5 });
  });

  it("restores a deleted draft as a draft", async () => {
    const { agent, headers } = await login(await appWith(db));
    const draft = await agent.post("/api/messages").set(headers).send({ ...note, draft: true }).expect(201);
    await agent.delete(`/api/messages/${draft.body.id}`).set(headers).expect(204);
    expect((await agent.post(`/api/messages/${draft.body.id}/restore`).set(headers).expect(200)).body.folder).toBe("drafts");
  });

  it("imports incoming mail as plain text without duplicates", async () => {
    const raw = [
      "Message-ID: <1@example.com>",
      "From: Friend <friend@example.com>",
      `To: ${email}`,
      "Subject: Hello",
      "Content-Type: text/html",
      "",
      '<p>Hi there</p><script>alert(1)</script><img src="https://tracker.test/p.gif">',
    ].join("\r\n");
    const source: MailSource = async (_cursor, handle) => handle("inbox", 7, { uid: 1, source: Buffer.from(raw) });
    const { agent, headers } = await login(await appWith(db, {}, { source }));
    expect((await agent.post("/api/sync").set(headers).expect(200)).body).toEqual({ configured: true, imported: 1 });
    expect((await agent.post("/api/sync").set(headers).expect(200)).body.imported).toBe(0);
    const inbox = await agent.get("/api/messages").expect(200);
    expect(inbox.body.items[0].body).toContain("Hi there");
    expect(inbox.body.items[0].body).not.toContain("<script");
  });
});
