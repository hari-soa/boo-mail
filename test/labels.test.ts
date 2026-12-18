import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/pool.js";
import { appWith, email, freshDb, login } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

describe("labels", () => {
  it("nests, renames, hides, counts and deletes like a mail client", async () => {
    const { agent, headers } = await login(await appWith(db));
    const create = (body: object) => agent.post("/api/labels").set(headers).send(body);
    const work = (await create({ name: "Work", color: "army" }).expect(201)).body;
    const client = (await create({ name: "Client", color: "indigo", parentId: work.id }).expect(201)).body;
    await create({ name: "client", color: "indigo", parentId: work.id }).expect(409);
    await create({ name: "Client", color: "indigo" }).expect(201);
    await create({ name: "Lost", color: "indigo", parentId: "00000000-0000-4000-8000-000000000000" }).expect(404);

    const update = (id: string, body: object) => agent.patch(`/api/labels/${id}`).set(headers).send(body);
    await update(work.id, { parentId: client.id }).expect(400);
    await update(client.id, { parentId: null }).expect(409);
    const renamed = await update(client.id, { name: "Customers", color: "teal", visible: false }).expect(200);
    expect(renamed.body).toMatchObject({ name: "Customers", color: "teal", visible: false, parentId: work.id });

    const note = { to: [email], subject: "s", body: "b", draft: false };
    await agent.post("/api/messages").set(headers).send(note).expect(201);
    const inbox = await agent.get("/api/messages?folder=inbox");
    await agent.patch(`/api/messages/${inbox.body.items[0].id}`).set(headers).send({ labelIds: [client.id] }).expect(200);
    const listed = await agent.get("/api/labels").expect(200);
    expect(listed.body.find((label: { id: string }) => label.id === client.id).unread).toBe(1);

    await agent.delete(`/api/labels/${work.id}`).set(headers).expect(204);
    expect((await agent.get("/api/labels")).body).toHaveLength(1);
    expect((await agent.get("/api/messages?folder=inbox")).body.total).toBe(1);
  });
});
