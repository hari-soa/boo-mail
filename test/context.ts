import type { Express } from "express";
import request from "supertest";
import { createApp, type Services } from "../src/app.js";
import { loadConfig, type Config } from "../src/config.js";
import { createPool, migrate, type Db } from "../src/db/pool.js";
import { loadDatabaseSettings } from "../src/db/settings.js";
import { hashPassword } from "../src/security/password.js";

export const origin = "http://localhost:5173";
export const email = "owner@boomail.test";
export const password = "a-very-long-test-password";

const testDatabase = {
  DB_HOST: process.env.TEST_DB_HOST ?? "localhost",
  DB_PORT: process.env.TEST_DB_PORT ?? "5432",
  DB_NAME: process.env.TEST_DB_NAME ?? "boomail_test",
  DB_USER: process.env.TEST_DB_USER ?? "boo",
  DB_PASSWORD: process.env.TEST_DB_PASSWORD ?? "boo",
};

export const testConfig = async (overrides: NodeJS.ProcessEnv = {}): Promise<Config> =>
  loadConfig({
    NODE_ENV: "test",
    APP_ORIGIN: origin,
    ...testDatabase,
    LOGIN_EMAIL: email,
    LOGIN_PASSWORD_HASH: await hashPassword(password),
    DATA_KEY: "ab".repeat(32),
    ...overrides,
  });

export const freshDb = async (): Promise<Db> => {
  const db = createPool(loadDatabaseSettings(testDatabase));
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
