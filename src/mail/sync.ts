import { createHash } from "node:crypto";
import { simpleParser, type AddressObject } from "mailparser";
import type { Db } from "../db/pool.js";
import type { Incoming } from "../push/notifier.js";
import type { Cursor, Mailbox, MailSource, RawMail } from "./imap.js";
import type { Labeler, StoredRule } from "./labeler.js";
import type { Content, MessageStore } from "./store.js";

const addresses = (field: AddressObject | AddressObject[] | undefined): string[] =>
  [field ?? []]
    .flat()
    .flatMap((group) => group.value)
    .flatMap((entry) => (entry.address ? [entry.address] : []));

const read = async (mail: RawMail): Promise<{ content: Content; date?: Date }> => {
  const parsed = await simpleParser(mail.source);
  const attachments = parsed.attachments.map((file) => file.filename ?? "unnamed");
  const notice = attachments.length ? `\n\n[Attachments kept on the mail server only: ${attachments.join(", ")}]` : "";
  const date = parsed.date && !Number.isNaN(parsed.date.getTime()) ? parsed.date : undefined;
  return {
    date,
    content: {
      from: parsed.from?.text ?? "unknown",
      to: addresses(parsed.to),
      cc: addresses(parsed.cc),
      subject: parsed.subject ?? "",
      body: `${parsed.text ?? ""}${notice}`,
    },
  };
};

const unreadable = (): { content: Content; date?: Date } => ({
  content: {
    from: "unknown",
    to: [],
    cc: [],
    subject: "Unreadable message",
    body: "BooMail could not read this message. Open it at your mail provider.",
  },
});

export const createSync = (
  db: Db,
  store: MessageStore,
  source: MailSource | undefined,
  announce: (mails: Incoming[]) => Promise<void> = async () => {},
  labeler?: Labeler,
) => {
  let running: Promise<number> | undefined;
  let cursors: Partial<Record<Mailbox, Cursor>> | undefined;

  const loadCursors = async (): Promise<Partial<Record<Mailbox, Cursor>>> => {
    const state = await db.query<{ mailbox: Mailbox; uid_validity: string; last_uid: string }>(
      "SELECT mailbox, uid_validity, last_uid FROM sync_cursors",
    );
    return Object.fromEntries(
      state.rows.map((row) => [row.mailbox, { uidValidity: Number(row.uid_validity), lastUid: Number(row.last_uid) }]),
    );
  };

  const pull = async (fetchNew: MailSource): Promise<number> => {
    let imported = 0;
    const arrived: Incoming[] = [];
    let rules: StoredRule[] | undefined;
    cursors ??= await loadCursors();
    const known = cursors;
    const fetching = fetchNew({ ...known }, async (mailbox, uidValidity, mail) => {
      const { content, date } = await read(mail).catch(unreadable);
      const id = await store.insert(content, mailbox === "junk" ? "spam" : "inbox", {
        isRead: false,
        externalId: createHash("sha256").update(mail.source).digest("hex"),
        date,
      });
      if (id) imported += 1;
      if (id && labeler) {
        rules ??= await labeler.rules();
        for (const labelId of labeler.classify(rules, content)) await labeler.attach([id], labelId);
      }
      if (id && mailbox === "inbox") arrived.push({ from: content.from, subject: content.subject, date });
      await db.query(
        `INSERT INTO sync_cursors (mailbox, uid_validity, last_uid) VALUES ($1, $2, $3)
         ON CONFLICT (mailbox) DO UPDATE SET uid_validity = $2, last_uid = $3`,
        [mailbox, uidValidity, mail.uid],
      );
      known[mailbox] = { uidValidity, lastUid: mail.uid };
    });
    try {
      await fetching;
    } finally {
      await announce(arrived).catch((error: Error) => console.error("Notification failed:", error.message));
    }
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
