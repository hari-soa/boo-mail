import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool, migrate } from "./db/pool.js";
import { startKeepAlive } from "./keepAlive.js";
import type { Labeler } from "./mail/labeler.js";
import type { Sync } from "./mail/sync.js";

const config = loadConfig();
const db = createPool(config);
await migrate(db);

const app = createApp(config, db);
const sync = app.locals.sync as Sync;
await (app.locals.labeler as Labeler).seedBrands();

const poll = () => sync.run().catch((error: Error) => console.error("Sync failed:", error.message));

if (sync.configured) {
  void poll();
  setInterval(poll, 60_000);
}

startKeepAlive(config);

app.listen(config.PORT, config.HOST, () => {
  console.log(`BooMail API listening on ${config.HOST}:${config.PORT}`);
});
