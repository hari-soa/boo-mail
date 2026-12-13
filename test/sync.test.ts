import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/pool.js";
import type { Mailbox, MailSource } from "../src/mail/imap.js";
import { appWith, freshDb, login } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

const mail = (sender: string, subject: string) =>
  Buffer.from(`Message-ID: <same@example.com>\r\nFrom: ${sender}\r\nSubject: ${subject}\r\n\r\nbody`);

const sourceOf =
  (messages: [Mailbox, Buffer][]): MailSource =>
  async (_cursors, handle) => {
    for (const [index, [mailbox, source]] of messages.entries()) {
      await handle(mailbox, 1, { uid: index + 1, source });
    }
  };

describe("synchronisation", () => {
  it("keeps distinct messages sharing an id and files junk as spam", async () => {
    const source = sourceOf([
      ["inbox", mail("a@gmail.com", "first")],
      ["inbox", mail("b@yahoo.com", "second")],
      ["junk", mail("c@outlook.com", "third")],
      ["junk", mail("a@gmail.com", "first")],
    ]);
    const { agent, headers } = await login(await appWith(db, {}, { source }));
    expect((await agent.post("/api/sync").set(headers)).body.imported).toBe(3);
    expect((await agent.get("/api/messages?folder=inbox")).body.total).toBe(2);
    expect((await agent.get("/api/messages?folder=spam")).body.items[0].subject).toBe("third");
  });
});
