import { simpleParser, type AddressObject } from "mailparser";
import type { Db } from "../db/pool.js";
import type { MailSource } from "./imap.js";
import type { MessageStore } from "./store.js";

const addresses = (field: AddressObject | AddressObject[] | undefined): string[] =>
  [field ?? []]
    .flat()
    .flatMap((group) => group.value)
    .flatMap((entry) => (entry.address ? [entry.address] : []));

export const createSync = (db: Db, store: MessageStore, source: MailSource | undefined) => {
  let running: Promise<number> | undefined;

  const pull = async (read: MailSource): Promise<number> => {
    const state = await db.query<{ uid_validity: string; last_uid: string }>(
      "SELECT uid_validity, last_uid FROM sync_state",
    );
    const row = state.rows[0];
    let imported = 0;
    await read(
      row && { uidValidity: Number(row.uid_validity), lastUid: Number(row.last_uid) },
      async (uidValidity, mail) => {
        const parsed = await simpleParser(mail.source);
        const attachments = parsed.attachments.map((file) => file.filename ?? "unnamed");
        const notice = attachments.length
          ? `\n\n[Attachments kept on the mail server only: ${attachments.join(", ")}]`
          : "";
        const id = await store.insert(
          {
            from: parsed.from?.text ?? "unknown",
            to: addresses(parsed.to),
            cc: addresses(parsed.cc),
            subject: parsed.subject ?? "",
            body: `${parsed.text ?? ""}${notice}`,
          },
          "inbox",
          { isRead: false, externalId: parsed.messageId ?? `${uidValidity}:${mail.uid}`, date: parsed.date },
        );
        if (id) imported += 1;
        await db.query(
          `INSERT INTO sync_state (id, uid_validity, last_uid) VALUES (true, $1, $2)
           ON CONFLICT (id) DO UPDATE SET uid_validity = $1, last_uid = $2`,
          [uidValidity, mail.uid],
        );
      },
    );
    return imported;
  };

  return {
    configured: Boolean(source),
    run: (): Promise<number> => {
      if (!source) return Promise.resolve(0);
      running ??= pull(source).finally(() => {
        running = undefined;
      });
      return running;
    },
  };
};

export type Sync = ReturnType<typeof createSync>;
