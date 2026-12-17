import nodemailer from "nodemailer";
import type { Config } from "../config.js";
import type { Content } from "./store.js";

export type Sender = (content: Content) => Promise<void>;

const relaySender = (url: string, secret: string): Sender => {
  return async ({ from, to, cc, subject, body }) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ from, to, cc, subject, body }),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Mail relay answered ${response.status}`);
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
  return async ({ from, to, cc, subject, body }) => {
    await transport.sendMail({ from, to, cc, subject, text: body });
  };
};
