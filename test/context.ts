import type { Express } from "express";
import request from "supertest";
import { createApp, type Services } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";
import { createPool, migrate, type Db } from "../src/db/pool.js";
import { hashPassword } from "../src/security/password.js";

export const origin = "http://localhost:5173";
export const email = "owner@boomail.test";
export const password = "a-very-long-test-password";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "postgres://boo:boo@localhost:5432/boomail_test";

export const testConfig = async (overrides: NodeJS.ProcessEnv = {}): Promise<Config> =>
  loadConfig({
    NODE_ENV: "test",
    APP_ORIGIN: origin,
    DATABASE_URL: databaseUrl,
    LOGIN_EMAIL: email,
    LOGIN_PASSWORD_HASH: await hashPassword(password),
    DATA_KEY: "ab".repeat(32),
    ...overrides,
  });

export const freshDb = async (): Promise<Db> => {
  const db = createPool(databaseUrl);
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(db);
  return db;
};

export const login = async (app: Express) => {
  const agent = request.agent(app);
  const response = await agent.post("/api/auth/login").set("Origin", origin).send({ email, password }).expect(200);
  const headers = { Origin: origin, "X-CSRF-Token": response.body.csrfToken as string };
  return { agent, headers };
};

export const appWith = async (
  db: Db,
  overrides: NodeJS.ProcessEnv = {},
  services: Services = {},
): Promise<Express> => createApp(await testConfig(overrides), db, services);
