import { fileURLToPath } from "node:url";
import path from "node:path";
import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler, type Express } from "express";
import { rateLimit } from "express-rate-limit";
import * as OpenApiValidator from "express-openapi-validator";
import helmet from "helmet";
import type { Config } from "./config.js";
import type { Db } from "./db/pool.js";
import { HttpError } from "./errors.js";
import { authRoutes } from "./routes/auth.js";
import { checkOrigin, requireSession } from "./security/middleware.js";

const apiSpec = fileURLToPath(new URL("../openapi.yaml", import.meta.url));

const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
  const status: number = Number.isInteger(error?.status) ? error.status : 500;
  if (status >= 500 && !(error instanceof HttpError)) console.error(error);
  const message =
    error instanceof HttpError ? error.message : status >= 500 ? "Internal server error" : "Invalid request";
  response.status(status).json({ error: message });
};

export const createApp = (config: Config, db: Db): Express => {
  const app = express();
  const production = config.NODE_ENV === "production";

  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", "data:"],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      strictTransportSecurity: production ? { maxAge: 63_072_000, includeSubDomains: true } : false,
      referrerPolicy: { policy: "no-referrer" },
      frameguard: { action: "deny" },
    }),
  );
  app.use((_request, response, next) => {
    response.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    response.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    next();
  });

  app.use("/api", (_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api", rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }));
  app.use("/api", checkOrigin(config), cookieParser(), requireSession(db, config));
  app.use("/api", express.json({ limit: "512kb" }));
  app.use(
    OpenApiValidator.middleware({
      apiSpec,
      validateRequests: true,
      validateResponses: config.NODE_ENV === "test",
      validateSecurity: false,
    }),
  );

  app.get("/api/health", (_request, response) => {
    response.json({ status: "ok" });
  });
  app.use("/api/auth", authRoutes(db, config));

  if (config.UI_DIST) {
    const root = path.resolve(config.UI_DIST);
    app.use(express.static(root, { index: "index.html" }));
  }

  app.use(handleError);
  return app;
};
