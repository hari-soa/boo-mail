import { z } from "zod";
import { databaseFields } from "./db/settings.js";

const optional = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined));

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    HOST: z.string().default("127.0.0.1"),
    APP_ORIGIN: z.url(),
    ...databaseFields,
    LOGIN_EMAIL: z.email().transform((value) => value.toLowerCase()),
    LOGIN_PASSWORD_HASH: z.string().startsWith("$argon2id$"),
    TOTP_SECRET: optional,
    DATA_KEY: z.string().regex(/^[0-9a-f]{64}$/i, "DATA_KEY must be 64 hex characters"),
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    UI_DIST: optional,
    SMTP_HOST: optional,
    SMTP_PORT: z.coerce.number().int().positive().default(465),
    SMTP_USER: optional,
    SMTP_PASSWORD: optional,
    MAIL_RELAY_URL: optional,
    MAIL_RELAY_SECRET: optional,
    VAPID_PUBLIC_KEY: optional,
    VAPID_PRIVATE_KEY: optional,
    PUSH_PREVIEW: z
      .enum(["true", "false", ""])
      .default("false")
      .transform((value) => value === "true"),
    IMAP_HOST: optional,
    IMAP_PORT: z.coerce.number().int().positive().default(993),
    IMAP_USER: optional,
    IMAP_PASSWORD: optional,
    RENDER_EXTERNAL_URL: optional,
    KEEP_ALIVE_SECONDS: z.coerce.number().int().min(0).default(14),
    KEEP_ALIVE_DB: z
      .enum(["true", "false", ""])
      .default("true")
      .transform((value) => value !== "false"),
  })
  .superRefine((env, context) => {
    if (env.MAIL_RELAY_URL && (env.MAIL_RELAY_SECRET?.length ?? 0) < 32) {
      context.addIssue({ code: "custom", path: ["MAIL_RELAY_SECRET"], message: "needs at least 32 characters" });
    }
    if (env.NODE_ENV !== "production") return;
    if (env.MAIL_RELAY_URL && !env.MAIL_RELAY_URL.startsWith("https://")) {
      context.addIssue({ code: "custom", path: ["MAIL_RELAY_URL"], message: "must use https in production" });
    }
    if (!env.TOTP_SECRET) {
      context.addIssue({ code: "custom", path: ["TOTP_SECRET"], message: "required in production" });
    }
    if (!env.APP_ORIGIN.startsWith("https://")) {
      context.addIssue({ code: "custom", path: ["APP_ORIGIN"], message: "must use https in production" });
    }
  });

export type Config = z.infer<typeof schema>;

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => schema.parse(env);
