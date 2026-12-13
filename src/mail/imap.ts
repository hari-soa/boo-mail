import { ImapFlow } from "imapflow";
import type { Config } from "../config.js";

export interface RawMail {
  uid: number;
  source: Buffer;
}

export type MailSource = (
  cursor: { uidValidity: number; lastUid: number } | undefined,
  handle: (uidValidity: number, mail: RawMail) => Promise<void>,
) => Promise<void>;

const batchSize = 200;
const maxBytes = 10 * 1024 * 1024;

export const imapSource = (config: Config): MailSource | undefined => {
  const { IMAP_HOST: host, IMAP_USER: user, IMAP_PASSWORD: pass, IMAP_PORT: port } = config;
  if (!host || !user || !pass) return undefined;
  return async (cursor, handle) => {
    const secure = port === 993;
    const client = new ImapFlow({
      host,
      port,
      secure,
      ...(secure ? {} : { doSTARTTLS: true }),
      auth: { user, pass },
      logger: false,
    });
    client.on("error", (error: Error) => console.error("IMAP error:", error.message));
    await client.connect();
    try {
      const lock = await client.getMailboxLock("INBOX");
      try {
        const mailbox = client.mailbox;
        if (!mailbox) return;
        const uidValidity = Number(mailbox.uidValidity);
        const lastUid = cursor?.uidValidity === uidValidity ? cursor.lastUid : 0;
        const found = (await client.search({ uid: `${lastUid + 1}:*` }, { uid: true })) || [];
        for (const uid of found.filter((value) => value > lastUid).slice(0, batchSize)) {
          const message = await client.fetchOne(String(uid), { source: { maxLength: maxBytes } }, { uid: true });
          if (message && message.source) await handle(uidValidity, { uid, source: message.source });
        }
      } finally {
        lock.release();
      }
    } finally {
      await client.logout();
    }
  };
};
