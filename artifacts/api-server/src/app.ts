import express, { type Express, type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import cookieParser from "cookie-parser";
import router, { publicRouter, googlePublicRouter } from "./routes";
import authRouter, { isDemoMode, sessionUser } from "./routes/auth";
import { logger } from "./lib/logger";
import { tenantContext } from "./middlewares/tenantContext";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors({ credentials: true, origin: true }));
// 16 MB JSON limit so base64 document uploads fit under the MongoDB 16 MB doc cap
app.use(express.json({ limit: "16mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Sign-in is built in: email + password, kept in a signed httpOnly cookie
// (see lib/auth.ts). DEMO_MODE=1 skips it for a public demo deployment.
app.use(async (req, _res, next) => {
  try {
    if (isDemoMode()) {
      (req as { auth?: unknown }).auth = { userId: "local-demo" };
    } else {
      const user = await sessionUser(req);
      (req as { auth?: unknown }).auth = user ? { userId: user.id } : null;
    }
    next();
  } catch (err) {
    next(err);
  }
});

app.get("/api/healthz", (_req, res) => {
  res.json({ status: "ok" });
});

// Kept for older bundles that ask before rendering: only "demo" matters now.
app.get("/api/auth-mode", (_req, res) => {
  res.json({ demo: isDemoMode() });
});

// Sign-up, sign-in, sign-out and password change. Public by nature.
app.use("/api", authRouter);

// Public, token-authenticated endpoints: client portal, signature pages and
// the subscribable calendar feed. Mounted before the auth guard so clients
// can open these links without a session.
app.use("/api", publicRouter);
// Google redirects the OAuth callback here without a session; the signed state
// parameter carries the workspace, so it must also stay off the auth guard.
app.use("/api", googlePublicRouter);

app.use("/api", (req, res, next) => {
  const userId = (req as { auth?: { userId?: string } | null }).auth?.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}, tenantContext, router);

// Last stop: anything thrown inside a route becomes a JSON answer the SPA can
// read, and is logged once with its stack. Without this Express 5 replies with
// an HTML page and nothing is recorded.
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  logger.error(
    { err, method: req.method, url: req.originalUrl?.split("?")[0] },
    "Unhandled request error",
  );
  if (res.headersSent) {
    next(err);
    return;
  }
  res.status(500).json({ error: "Something went wrong on the server." });
});

export default app;
