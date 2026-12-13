import nodemailer from "nodemailer";
import type { Config } from "../config.js";
import type { Content } from "./store.js";

export type Sender = (content: Content) => Promise<void>;

export const smtpSender = (config: Config): Sender | undefined => {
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
