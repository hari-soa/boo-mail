import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../src/db/pool.js";
import { smtpSender } from "../src/mail/smtp.js";
import type { MailSource } from "../src/mail/imap.js";
import { createMessageStore } from "../src/mail/store.js";
import { createSync } from "../src/mail/sync.js";
import { createCipher } from "../src/security/crypto.js";
import { freshDb, testConfig } from "./context.js";

let db: Db;

beforeEach(async () => {
  await db?.end();
  db = await freshDb();
});

afterAll(async () => {
  await db.end();
});

describe("free hosting", () => {
  it("does not query the database while there is no new mail", async () => {
    const source: MailSource = async () => {};
    const sync = createSync(db, createMessageStore(db, createCipher("ab".repeat(32))), source);
    await sync.run();
    const query = vi.spyOn(db, "query");
    await sync.run();
    expect(query).not.toHaveBeenCalled();
    query.mockRestore();
  });

  it("sends through the relay with its secret", async () => {
    const secret = "s".repeat(32);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
    const config = await testConfig({ MAIL_RELAY_URL: "https://ui.example/api/relay", MAIL_RELAY_SECRET: secret });
    await smtpSender(config)?.({ from: "a@b.co", to: ["c@d.co"], cc: [], subject: "s", body: "b" });
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://ui.example/api/relay",
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Bearer ${secret}` }) }),
    );
    fetchSpy.mockRestore();
  });

  it("explains why the relay refused a message", async () => {
    const config = await testConfig({ MAIL_RELAY_URL: "https://ui.example/api/relay", MAIL_RELAY_SECRET: "s".repeat(32) });
    const mail = { from: "a@b.co", to: ["c@d.co"], cc: [], subject: "s", body: "b" };
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(smtpSender(config)?.(mail)).rejects.toThrow(/MAIL_RELAY_SECRET/);
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ code: "EAUTH" }), { status: 502 }));
    await expect(smtpSender(config)?.(mail)).rejects.toThrow(/app password/);
    fetchSpy.mockRestore();
  });

  it("refuses a short relay secret", async () => {
    await expect(testConfig({ MAIL_RELAY_URL: "https://ui.example/api/relay", MAIL_RELAY_SECRET: "short" })).rejects.toThrow();
  });
});
