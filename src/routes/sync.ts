import { Router } from "express";
import { HttpError } from "../errors.js";
import type { Sync } from "../mail/sync.js";

export const syncRoutes = (sync: Sync): Router => {
  const router = Router();

  router.post("/", async (_request, response) => {
    try {
      response.json({ configured: sync.configured, imported: await sync.run() });
    } catch (error) {
      console.error("Sync failed:", error instanceof Error ? error.message : error);
      throw new HttpError(502, "Could not reach the mail server");
    }
  });

  return router;
};
