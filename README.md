# BooMail API

Private, single-user mailbox backend built with Express, TypeScript and PostgreSQL. The web client lives in [boo-mail-ui](https://github.com/hari-soa/boo-mail-ui).

## Requirements

- Node.js 22 or newer
- PostgreSQL 16

## Getting started

```sh
npm ci
cp .env.example .env
npm run setup
npm run migrate
npm run dev
```

Create the PostgreSQL database, then describe it in `.env`:

| Variable | Purpose | Default |
| --- | --- | --- |
| `DB_HOST` | Server address | `localhost` |
| `DB_PORT` | Server port | `5432` |
| `DB_NAME` | Database name | required |
| `DB_USER` | Database user | required |
| `DB_PASSWORD` | Database password, written as is, without URL encoding | required |
| `DB_SSL` | `true` to require a verified TLS connection (Neon) | `false` |

`npm run setup` asks for your login email and password, then prints `LOGIN_PASSWORD_HASH`, `TOTP_SECRET`, `DATA_KEY`, `MAIL_RELAY_SECRET` and the `VAPID_*` keys. Copy them into `.env`, replacing the empty entries, and add the `otpauth://` link to an authenticator app.

Keep a copy of `DATA_KEY` somewhere safe and separate from the database. Without it, stored mail cannot be recovered.

## Real email

BooMail is a mail client with its own encrypted storage, not a mail server. To exchange mail with other people you need a mailbox at a mail provider (ideally on your own domain) whose address matches `LOGIN_EMAIL`.

| Variable | Purpose |
| --- | --- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Sending. Port 465 uses TLS, other ports require STARTTLS. |
| `MAIL_RELAY_URL`, `MAIL_RELAY_SECRET` | Sending through the relay of `boo-mail-ui`, for hosts that block SMTP. Replaces `SMTP_*`. |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASSWORD` | Receiving. The inbox and the junk folder are checked every minute. |

Without SMTP, only notes addressed to yourself are delivered.

Mail from any sender is received, as long as it reaches the inbox or junk folder of the connected mailbox.

The connected mailbox must accept a password over IMAP:

| Provider of the connected mailbox | Works |
| --- | --- |
| Gmail (personal) | Yes, with an app password (requires 2-Step Verification) |
| Yahoo | Yes, with an app password |
| Google Workspace | No, requires OAuth |
| Outlook.com, Hotmail, Microsoft 365 | No, requires OAuth |

An existing inbox is imported oldest first, 200 messages per folder and per minute.

## Labels

BooMail creates fixed labels for the services that write to you: GitHub (white), Vercel (graphite), Render (indigo), Google (blue), Neon (green) and Postman (orange). A fixed label keeps its name and color, can be hidden but not deleted, and is applied to incoming mail by sender domain (`github.com`, `vercel.com`, `render.com`, `google.com`, `neon.tech`, `postman.com`). An existing top-level label with the same name is adopted.

Any label can also have its own rules, from the client: a sender address (`news@example.com`), a sender domain (`example.com`) or a keyword in the subject or body. A new rule is applied to the mail already received, then to every new message. Rules apply to incoming mail only.

## Notifications

| Variable | Purpose | Default |
| --- | --- | --- |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Web Push keys, printed by `npm run setup` | notifications off |
| `PUSH_PREVIEW` | `true` shows the sender and subject on the lock screen | `false` |

Each device is registered from the client. It keeps receiving notifications after you sign out, until you turn them off on that device. A device without network gets them when it reconnects, within 7 days. Changing the keys removes every device. Only new inbox mail less than a day old is announced, checked once a minute.

## Tests

The tests erase the `public` schema of the database given by `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_NAME`, `TEST_DB_USER` and `TEST_DB_PASSWORD` (defaults: `localhost`, `5432`, `boomail_test`, `boo`, `boo`). Never point them at real data.

```sh
npm test
```

## API

[openapi.yaml](openapi.yaml) is the contract. Incoming requests are validated against it.

## Free hosting: Neon, Render and Vercel

No Google client ID is needed. BooMail reads a dedicated mailbox with IMAP and a password. For Gmail, that is an app password.

### 1. Neon (database)

Create a project, then copy the host, database, user and password into the `DB_*` variables and set `DB_SSL=true`.

### 2. Render (API)

Create a Blueprint from this repository ([render.yaml](render.yaml)) and fill in the variables it asks for. `APP_ORIGIN` is the Vercel address of the client, without a trailing slash.

### 3. Vercel (client and mail relay)

Follow the README of `boo-mail-ui`. Render free services cannot open ports 25, 465 or 587, so set `MAIL_RELAY_URL=https://your-client.vercel.app/api/relay` and the same `MAIL_RELAY_SECRET` on both sides. The `SMTP_*` variables then live on Vercel.

### 4. Keep the API and database awake

The server pings its own public address every 840 seconds (14 minutes), which keeps the Render free service from sleeping after 15 minutes without traffic. The database is not pinged: Neon wakes it on the next request, after about a second.

| Variable | Purpose | Default |
| --- | --- | --- |
| `KEEP_ALIVE_SECONDS` | Delay between two pings, `0` turns them off | `840` |
| `RENDER_EXTERNAL_URL` | Public address of the API, set by Render | server ping off |

A sleeping server cannot ping itself. To wake it after an outage, create a free job on a scheduler such as cron-job.org that requests `https://your-api.onrender.com/api/health` every 10 minutes.

### Free plan limits

| Service | Limit | Effect on BooMail |
| --- | --- | --- |
| Neon | 100 compute hours and 1 GB per project each month | The database sleeps when idle, so the hours last the whole month. Pinging it would keep it awake: at 0.25 CU the 100 hours would last about 16 days |
| Render | 750 instance hours per month | Enough for one service running all month |
| Vercel Hobby | Personal, non-commercial use only | A commercial use needs a paid plan |

Check the current limits of each provider, they change.

## Self-hosting

1. Build the client in `boo-mail-ui` with `npm run build`.
2. Set `NODE_ENV=production`, `APP_ORIGIN=https://your.domain`, `UI_DIST=/path/to/boo-mail-ui/dist` and `TRUST_PROXY=1`.
3. Run `npm run build && npm start` behind an HTTPS reverse proxy.

Set `TRUST_PROXY` to the exact number of proxies in front of the app, otherwise login limits apply to the wrong address.

## Security

- One account, defined by the environment. There is no sign-up and no password reset.
- Argon2id password hashing and TOTP codes that cannot be replayed (required in production).
- The code is asked on the first sign-in of each browser or installed app, then remembered for up to 400 days after the last sign-in. Changing `LOGIN_PASSWORD_HASH` or `TOTP_SECRET` makes every device ask again.
- To change the password, run `npm run setup` and copy only the new `LOGIN_PASSWORD_HASH`. Replacing `DATA_KEY` would make stored mail unreadable.
- Server-side sessions, 30 minutes idle and 12 hours maximum, in `HttpOnly`, `SameSite=Strict` cookies.
- CSRF tokens, origin checks, strict Content Security Policy and no framing.
- 5 failed logins per address and 30 in total every 15 minutes.
- Sender, recipients, subject and body are encrypted with AES-256-GCM. Dates, folders, flags and label names are not.
- Incoming HTML is converted to plain text.

No software is impossible to break. Keep the server and dependencies updated, never commit `.env`, use full-disk encryption and back up the database.

Anyone who controls the running server can read the key and therefore the mail. The mail provider also keeps its own copy of messages.

## Limitations

- Attachments are not stored or sent. They stay on the mail server.
- The IMAP folder is only read: deleting in BooMail does not delete on the provider.
- Search decrypts messages in memory, which suits a personal mailbox.
