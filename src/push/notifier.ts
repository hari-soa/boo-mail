import { sendNotification } from "web-push";
import type { Config } from "../config.js";
import type { Db } from "../db/pool.js";

export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface Incoming {
  from: string;
  subject: string;
  date?: Date;
}

export type Delivery = (subscription: Subscription, payload: string) => Promise<unknown>;

const pushServices = [
  "fcm.googleapis.com",
  ".push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com",
];
const recentMilliseconds = 24 * 60 * 60 * 1000;
const keptDevices = 10;
const keptSeconds = 7 * 24 * 60 * 60;

export const isPushEndpoint = (endpoint: string): boolean => {
  if (!URL.canParse(endpoint)) return false;
  const { protocol, hostname, port } = new URL(endpoint);
  return (
    protocol === "https:" &&
    !port &&
    pushServices.some((service) => (service.startsWith(".") ? hostname.endsWith(service) : hostname === service))
  );
};

const webPushDelivery = (config: Config): Delivery | undefined => {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = config;
  if (!publicKey || !privateKey) return undefined;
  const vapidDetails = { subject: `mailto:${config.LOGIN_EMAIL}`, publicKey, privateKey };
  return (subscription, payload) =>
    sendNotification(subscription, payload, { vapidDetails, TTL: keptSeconds, urgency: "high", timeout: 10_000 });
};

export const createNotifier = (db: Db, config: Config, delivery = webPushDelivery(config)) => {
  const subscribe = async ({ endpoint, keys }: Subscription): Promise<void> => {
    await db.query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = $2, auth = $3, created_at = now()`,
      [endpoint, keys.p256dh, keys.auth],
    );
    await db.query(
      `DELETE FROM push_subscriptions WHERE endpoint NOT IN
         (SELECT endpoint FROM push_subscriptions ORDER BY created_at DESC LIMIT ${keptDevices})`,
    );
  };

  const unsubscribe = async (endpoint: string): Promise<void> => {
    await db.query("DELETE FROM push_subscriptions WHERE endpoint = $1", [endpoint]);
  };

  const describe = (mails: Incoming[]) => {
    const [first] = mails;
    if (mails.length > 1) return { title: "BooMail", body: `${mails.length} new messages` };
    if (config.PUSH_PREVIEW && first) {
      return { title: first.from.slice(0, 100), body: first.subject.slice(0, 150) || "(no subject)" };
    }
    return { title: "BooMail", body: "New message" };
  };

  const notify = async (mails: Incoming[]): Promise<void> => {
    const recent = mails.filter((mail) => !mail.date || Date.now() - mail.date.getTime() < recentMilliseconds);
    if (!delivery || !recent.length) return;
    const result = await db.query<{ endpoint: string; p256dh: string; auth: string }>(
      "SELECT endpoint, p256dh, auth FROM push_subscriptions",
    );
    const payload = JSON.stringify(describe(recent));
    await Promise.all(
      result.rows.map(async ({ endpoint, p256dh, auth }) => {
        try {
          await delivery({ endpoint, keys: { p256dh, auth } }, payload);
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) await unsubscribe(endpoint);
          else console.error("Notification failed:", status ?? (error as Error).message);
        }
      }),
    );
  };

  return { publicKey: delivery ? (config.VAPID_PUBLIC_KEY ?? null) : null, subscribe, unsubscribe, notify };
};

export type Notifier = ReturnType<typeof createNotifier>;
