import { createPool, migrate } from "../src/db/pool.js";
import { loadDatabaseSettings } from "../src/db/settings.js";

const db = createPool(loadDatabaseSettings());
await migrate(db);
await db.end();
console.log("Database is up to date");
