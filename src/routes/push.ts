import { Router } from "express";
import { HttpError } from "../errors.js";
import { isPushEndpoint, type Notifier, type Subscription } from "../push/notifier.js";

export const pushRoutes = (notifier: Notifier): Router => {
  const router = Router();

  router.get("/", (_request, response) => {
    response.json({ publicKey: notifier.publicKey });
  });

  router.post("/subscribe", async (request, response) => {
    const subscription = request.body as Subscription;
    if (!notifier.publicKey) throw new HttpError(503, "Notifications are not configured");
    if (!isPushEndpoint(subscription.endpoint)) throw new HttpError(400, "Unknown push service");
    await notifier.subscribe(subscription);
    response.status(204).end();
  });

  router.post("/unsubscribe", async (request, response) => {
    await notifier.unsubscribe((request.body as { endpoint: string }).endpoint);
    response.status(204).end();
  });

  return router;
};
