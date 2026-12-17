import nodemailer from "nodemailer";
import type { Config } from "../config.js";
import type { Content } from "./store.js";

export type Sender = (content: Content) => Promise<void>;

export class SendError extends Error {}

const smtpReasons: Record<string, string> = {
  EAUTH: "the mail provider rejected the login, check SMTP_USER and the app password",
  EENVELOPE: "the mail provider refused a recipient or the sender address",
  ECONNECTION: "the SMTP server cannot be reached",
  ESOCKET: "the SMTP server cannot be reached",
  ETIMEDOUT: "the SMTP server did not answer, some free hosts block SMTP and need MAIL_RELAY_URL",
};

const relayReasons: Record<number, string> = {
  400: "the mail relay rejected the addresses or the content",
  401: "the mail relay refused access, check that MAIL_RELAY_SECRET is the same on both sides",
  403: "MAIL_RELAY_URL does not lead to the mail relay",
  404: "MAIL_RELAY_URL does not lead to the mail relay",
  503: "SMTP settings or MAIL_RELAY_SECRET are missing on the mail relay",
};

const smtpError = (code: unknown, fallback: string): SendError =>
  new SendError((typeof code === "string" && smtpReasons[code]) || fallback);

const relaySender = (url: string, secret: string): Sender => {
  return async ({ from, to, cc, subject, body }) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ from, to, cc, subject, body }),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    }).catch(() => {
      throw new SendError("the mail relay cannot be reached, check MAIL_RELAY_URL");
    });
    if (response.ok) return;
    const fallback = relayReasons[response.status] ?? `the mail relay answered ${response.status}`;
    const details = (await response.json().catch(() => undefined)) as { code?: unknown } | undefined;
    throw smtpError(details?.code, fallback);
  };
};

export const smtpSender = (config: Config): Sender | undefined => {
  if (config.MAIL_RELAY_URL && config.MAIL_RELAY_SECRET) {
    return relaySender(config.MAIL_RELAY_URL, config.MAIL_RELAY_SECRET);
  }
  if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD) return undefined;
  const transport = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: true,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD },
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const account = config.SMTP_USER.includes("@") ? config.SMTP_USER : undefined;
  return async ({ from, to, cc, subject, body }) => {
    try {
      await transport.sendMail({ from: account ?? from, to, cc, subject, text: body });
    } catch (error) {
      throw smtpError((error as { code?: unknown }).code, "the SMTP server rejected the message");
    }
  };
};
