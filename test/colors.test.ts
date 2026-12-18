import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { migrate, type Db } from "../src/db/pool.js";
import { appWith, freshDb, login } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

describe("label colors", () => {
  it("no longer offers the pink colors and moves old labels to a new one", async () => {
    const { agent, headers } = await login(await appWith(db));
    await agent.post("/api/labels").set(headers).send({ name: "Old", color: "burgundy" }).expect(400);
    await agent.post("/api/labels").set(headers).send({ name: "Old", color: "plum" }).expect(400);
    for (const color of ["white", "blue", "orange", "green", "graphite", "indigo"]) {
      await agent.post("/api/labels").set(headers).send({ name: color, color }).expect(201);
    }
    await db.query("DELETE FROM labels");
    await db.query("INSERT INTO labels (id, name, color) VALUES (gen_random_uuid(), 'A', 'burgundy'), (gen_random_uuid(), 'B', 'plum')");
    await migrate(db);
    const colors = (await agent.get("/api/labels")).body.map((label: { name: string; color: string }) => [label.name, label.color]);
    expect(colors).toEqual([["A", "rust"], ["B", "indigo"]]);
  });
});
