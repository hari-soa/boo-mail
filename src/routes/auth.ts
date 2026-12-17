import { Router } from "express";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";
import { HttpError } from "../errors.js";
import { createDeviceToken, deviceCookieName, deviceCookieOptions, isTrustedDevice } from "../security/device.js";
import { cookieName, cookieOptions, readSession } from "../security/middleware.js";
import { verifyPassword } from "../security/password.js";
import { createSession, destroySession, type Session } from "../security/sessions.js";
import { clearAttempts, registerAttempt } from "../security/throttle.js";
import { matchTotp } from "../security/totp.js";

const consumeCode = async (db: Db, secret: string, code: string): Promise<boolean> => {
  const step = matchTotp(secret, code);
  if (step === undefined) return false;
  await db.query("DELETE FROM totp_uses WHERE step < $1", [step - 10]);
  const result = await db.query("INSERT INTO totp_uses (step) VALUES ($1) ON CONFLICT DO NOTHING", [step]);
  return result.rowCount === 1;
};

export const authRoutes = (db: Db, config: Config): Router => {
  const router = Router();
  const totpRequired = Boolean(config.TOTP_SECRET);

  router.get("/session", async (request, response) => {
    const session = await readSession(db, config, request);
    response.json(
      session
        ? { authenticated: true, totpRequired, email: config.LOGIN_EMAIL, csrfToken: session.csrfToken }
        : { authenticated: false, totpRequired },
    );
  });

  router.post("/login", async (request, response) => {
    const ip = request.ip ?? "unknown";
    if (!(await registerAttempt(db, ip))) throw new HttpError(429, "Too many attempts, try again later");

    const { email, password, code } = request.body as { email: string; password: string; code?: string };
    const passwordMatches = await verifyPassword(config.LOGIN_PASSWORD_HASH, password);
    const emailMatches = email.trim().toLowerCase() === config.LOGIN_EMAIL;
    if (!passwordMatches || !emailMatches) throw new HttpError(401, "Invalid credentials");

    if (config.TOTP_SECRET && !isTrustedDevice(config, request)) {
      if (!code) {
        response.json({ authenticated: false, totpRequired, codeRequired: true });
        return;
      }
      if (!(await consumeCode(db, config.TOTP_SECRET, code))) throw new HttpError(401, "Invalid code");
    }

    await clearAttempts(db, ip);
    const previous = await readSession(db, config, request);
    if (previous) await destroySession(db, previous.tokenHash);
    const { token, csrfToken } = await createSession(db);
    response.cookie(cookieName(config), token, cookieOptions(config));
    if (totpRequired) {
      response.cookie(deviceCookieName(config), createDeviceToken(config), deviceCookieOptions(config));
    }
    response.json({ authenticated: true, totpRequired, email: config.LOGIN_EMAIL, csrfToken });
  });

  router.post("/logout", async (_request, response) => {
    await destroySession(db, (response.locals.session as Session).tokenHash);
    response.clearCookie(cookieName(config), { ...cookieOptions(config), maxAge: undefined });
    response.status(204).end();
  });

  return router;
};
