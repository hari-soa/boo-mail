import { timingSafeEqual } from "node:crypto";
import type { CookieOptions, Request, RequestHandler } from "express";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { HttpError } from "../errors.js";
import { absoluteHours, findSession, type Session } from "./sessions.js";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
const publicPaths = new Set(["/health", "/auth/session", "/auth/login"]);

export const cookieName = (config: Config): string =>
  config.NODE_ENV === "production" ? "__Host-boomail_session" : "boomail_session";

export const cookieOptions = (config: Config): CookieOptions => ({
  httpOnly: true,
  secure: config.NODE_ENV === "production",
  sameSite: "strict",
  path: "/",
  maxAge: absoluteHours * 60 * 60 * 1000,
});

export const readSession = async (db: Db, config: Config, request: Request): Promise<Session | undefined> => {
  const token: unknown = request.cookies?.[cookieName(config)];
  return typeof token === "string" && token ? findSession(db, token) : undefined;
};

const sameValue = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

export const checkOrigin =
  (config: Config): RequestHandler =>
  (request, _response, next) => {
    if (!safeMethods.has(request.method) && request.get("origin") !== new URL(config.APP_ORIGIN).origin) {
      throw new HttpError(403, "Forbidden origin");
    }
    next();
  };

export const requireSession =
  (db: Db, config: Config): RequestHandler =>
  async (request, response, next) => {
    if (publicPaths.has(request.path.toLowerCase().replace(/\/+$/, ""))) return next();
    const session = await readSession(db, config, request);
    if (!session) throw new HttpError(401, "Authentication required");
    if (!safeMethods.has(request.method) && !sameValue(request.get("x-csrf-token") ?? "", session.csrfToken)) {
      throw new HttpError(403, "Invalid CSRF token");
    }
    response.locals.session = session;
    next();
  };
