import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db/pool.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
await migrate(db);

createApp(config, db).listen(config.PORT, config.HOST, () => {
  console.log(`BooMail API listening on ${config.HOST}:${config.PORT}`);
});
