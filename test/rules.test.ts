import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/pool.js";
import type { MailSource } from "../src/mail/imap.js";
import { createLabeler } from "../src/mail/labeler.js";
import { cleanPattern, matches } from "../src/mail/rules.js";
import { createMessageStore } from "../src/mail/store.js";
import { createCipher } from "../src/security/crypto.js";
import { appWith, email, freshDb, login } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

const mail = (from: string, subject = "s", body = "b") => ({ from, to: [email], cc: [], subject, body });

const raw = (from: string, subject: string, id: number) =>
  Buffer.from(
    [`Message-ID: <${id}@example.com>`, `From: ${from}`, `To: ${email}`, `Subject: ${subject}`, "", "Hello"].join("\r\n"),
  );

describe("label rules", () => {
  it("matches senders by address or domain and keywords in the subject or body", () => {
    const github = mail('"vercel[bot]" <notifications@github.com>');
    expect(matches({ kind: "sender", pattern: "github.com" }, github)).toBe(true);
    expect(matches({ kind: "sender", pattern: "notifications@github.com" }, github)).toBe(true);
    expect(matches({ kind: "sender", pattern: "other@github.com" }, github)).toBe(false);
    expect(matches({ kind: "sender", pattern: "hub.com" }, github)).toBe(false);
    expect(matches({ kind: "sender", pattern: "google.com" }, mail("a@accounts.google.com"))).toBe(true);
    expect(matches({ kind: "keyword", pattern: "invoice" }, mail("x@y.co", "Your INVOICE"))).toBe(true);
    expect(matches({ kind: "keyword", pattern: "invoice" }, mail("x@y.co", "Hi", "see invoice 4"))).toBe(true);
    expect(matches({ kind: "keyword", pattern: "invoice" }, mail("x@y.co"))).toBe(false);
  });

  it("cleans and validates patterns", () => {
    expect(cleanPattern("sender", " *@Example.com ")).toBe("example.com");
    expect(cleanPattern("sender", "News@Example.com")).toBe("news@example.com");
    expect(() => cleanPattern("sender", "not an address")).toThrow();
    expect(() => cleanPattern("keyword", "a")).toThrow();
  });

  it("creates the fixed labels once, with their colors, and adopts an existing label", async () => {
    const { agent, headers } = await login(await appWith(db));
    const mine = await agent.post("/api/labels").set(headers).send({ name: "github", color: "slate" }).expect(201);
    const labeler = createLabeler(db, createMessageStore(db, createCipher("ab".repeat(32))));
    await labeler.seedBrands();
    await labeler.seedBrands();
    const labels = (await agent.get("/api/labels").expect(200)).body as { id: string; name: string; color: string; system: boolean }[];
    const fixed = Object.fromEntries(labels.filter((label) => label.system).map((label) => [label.name.toLowerCase(), label]));
    expect(Object.keys(fixed).sort()).toEqual(["github", "google", "neon", "postman", "render", "vercel"]);
    expect(fixed.github).toMatchObject({ id: mine.body.id, color: "white" });
    expect(fixed.google?.color).toBe("blue");
    expect(fixed.postman?.color).toBe("orange");
    expect(fixed.neon?.color).toBe("green");
    expect(labels).toHaveLength(6);
  });

  it("keeps fixed labels fixed but lets you hide them", async () => {
    const { agent, headers } = await login(await appWith(db));
    const labeler = createLabeler(db, createMessageStore(db, createCipher("ab".repeat(32))));
    await labeler.seedBrands();
    const [first] = (await agent.get("/api/labels")).body as { id: string; rules: { id: string; builtin: boolean }[] }[];
    const url = `/api/labels/${first?.id}`;
    await agent.patch(url).set(headers).send({ name: "Other" }).expect(400);
    await agent.patch(url).set(headers).send({ color: "slate" }).expect(400);
    await agent.delete(url).set(headers).expect(400);
    await agent.patch(url).set(headers).send({ visible: false }).expect(200);
    await agent.delete(`${url}/rules/${first?.rules[0]?.id}`).set(headers).expect(404);
  });

  it("labels incoming mail from the fixed and the custom rules", async () => {
    const source: MailSource = async (_cursors, handle) => {
      await handle("inbox", 1, { uid: 1, source: raw("GitHub <notifications@github.com>", "PR merged", 1) });
      await handle("inbox", 1, { uid: 2, source: raw("Shop <orders@shop.example>", "Invoice 42", 2) });
      await handle("inbox", 1, { uid: 3, source: raw("Friend <friend@example.org>", "Hello", 3) });
    };
    const app = await appWith(db, {}, { source });
    const { agent, headers } = await login(app);
    await createLabeler(db, createMessageStore(db, createCipher("ab".repeat(32)))).seedBrands();
    const money = (await agent.post("/api/labels").set(headers).send({ name: "Money", color: "ochre" }).expect(201)).body;
    await agent.post(`/api/labels/${money.id}/rules`).set(headers).send({ kind: "keyword", pattern: "invoice" }).expect(201);
    await agent.post("/api/sync").set(headers).expect(200);
    const inbox = (await agent.get("/api/messages?folder=inbox")).body.items as { subject: string; labelIds: string[] }[];
    const labels = (await agent.get("/api/labels")).body as { id: string; name: string }[];
    const nameOf = (id: string) => labels.find((label) => label.id === id)?.name;
    const byName = Object.fromEntries(inbox.map((item) => [item.subject, item.labelIds.map(nameOf)]));
    expect(byName).toEqual({ "PR merged": ["GitHub"], "Invoice 42": ["Money"], Hello: [] });
  });

  it("applies a new rule to the mail already received and manages rules", async () => {
    const { agent, headers } = await login(await appWith(db));
    await agent.post("/api/messages").set(headers).send({ to: [email], subject: "Quarterly report", body: "b", draft: false }).expect(201);
    const label = (await agent.post("/api/labels").set(headers).send({ name: "Reports", color: "teal" }).expect(201)).body;
    const rules = `/api/labels/${label.id}/rules`;
    await agent.post(rules).set(headers).send({ kind: "sender", pattern: "nope" }).expect(400);
    await agent.post(rules).set(headers).send({ kind: "keyword", pattern: "x" }).expect(400);
    const created = await agent.post(rules).set(headers).send({ kind: "keyword", pattern: "Report" }).expect(201);
    expect(created.body).toMatchObject({ kind: "keyword", pattern: "report", builtin: false, applied: 1 });
    await agent.post(rules).set(headers).send({ kind: "keyword", pattern: "report" }).expect(409);
    expect((await agent.get(`/api/messages?folder=all&label=${label.id}`)).body.total).toBe(1);
    expect((await agent.get("/api/labels")).body[0].rules).toHaveLength(1);
    await agent.delete(`${rules}/${created.body.id}`).set(headers).expect(204);
    await agent.delete(`${rules}/${created.body.id}`).set(headers).expect(404);
  });
});
