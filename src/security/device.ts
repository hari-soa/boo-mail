import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { CookieOptions, Request } from "express";
import type { Config } from "../config.js";
import { cookieOptions } from "./middleware.js";

const trustedDays = 400;

export const deviceCookieName = (config: Config): string =>
  config.NODE_ENV === "production" ? "__Host-boomail_device" : "boomail_device";

export const deviceCookieOptions = (config: Config): CookieOptions => ({
  ...cookieOptions(config),
  maxAge: trustedDays * 24 * 60 * 60 * 1000,
});

const sign = (config: Config, id: string): Buffer =>
  createHmac("sha256", Buffer.from(config.DATA_KEY, "hex"))
    .update(JSON.stringify(["trusted-device", id, config.LOGIN_EMAIL, config.LOGIN_PASSWORD_HASH, config.TOTP_SECRET]))
    .digest();

export const createDeviceToken = (config: Config): string => {
  const id = randomBytes(16).toString("base64url");
  return `${id}.${sign(config, id).toString("base64url")}`;
};

export const isTrustedDevice = (config: Config, request: Request): boolean => {
  const token: unknown = request.cookies?.[deviceCookieName(config)];
  if (typeof token !== "string") return false;
  const [id = "", signature = ""] = token.split(".");
  const expected = sign(config, id);
  const received = Buffer.from(signature, "base64url");
  return expected.length === received.length && timingSafeEqual(expected, received);
};
