import { createPool, migrate } from "../src/db/pool.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");

const db = createPool(connectionString);
await migrate(db);
await db.end();
console.log("Database is up to date");
