import { z } from "zod";

export const databaseFields = {
  DB_HOST: z.string().min(1).default("localhost"),
  DB_PORT: z.coerce.number().int().positive().default(5432),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_SSL: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
};

const databaseSchema = z.object(databaseFields);

export type DatabaseSettings = z.infer<typeof databaseSchema>;

export const loadDatabaseSettings = (env: NodeJS.ProcessEnv = process.env): DatabaseSettings => {
  return databaseSchema.parse(env);
};
