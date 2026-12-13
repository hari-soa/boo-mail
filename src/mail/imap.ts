import { ImapFlow } from "imapflow";
import type { Config } from "../config.js";

export interface RawMail {
  uid: number;
  source: Buffer;
}

export type Mailbox = "inbox" | "junk";

export interface Cursor {
  uidValidity: number;
  lastUid: number;
}

export type MailSource = (
  cursors: Partial<Record<Mailbox, Cursor>>,
  handle: (mailbox: Mailbox, uidValidity: number, mail: RawMail) => Promise<void>,
) => Promise<void>;

const batchSize = 200;
const maxBytes = 10 * 1024 * 1024;

const readMailbox = async (
  client: ImapFlow,
  path: string,
  cursor: Cursor | undefined,
  handle: (uidValidity: number, mail: RawMail) => Promise<void>,
): Promise<void> => {
  const lock = await client.getMailboxLock(path);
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
};

export const imapSource = (config: Config): MailSource | undefined => {
  const { IMAP_HOST: host, IMAP_USER: user, IMAP_PASSWORD: pass, IMAP_PORT: port } = config;
  if (!host || !user || !pass) return undefined;
  return async (cursors, handle) => {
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
      const junk = (await client.list()).find((entry) => entry.specialUse === "\\Junk");
      const mailboxes: [Mailbox, string][] = [["inbox", "INBOX"]];
      if (junk) mailboxes.push(["junk", junk.path]);
      for (const [mailbox, path] of mailboxes) {
        await readMailbox(client, path, cursors[mailbox], (uidValidity, mail) => handle(mailbox, uidValidity, mail));
      }
    } finally {
      await client.logout();
    }
  };
};
