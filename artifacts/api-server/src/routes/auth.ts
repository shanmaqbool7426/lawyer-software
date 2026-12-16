import { Router, type IRouter, type Request } from "express";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { MemberModel, OrganizationModel, UserModel } from "@workspace/db";
import {
  MIN_PASSWORD,
  SESSION_COOKIE,
  clearFailures,
  clearSessionCookie,
  hashPassword,
  isEmail,
  isLockedOut,
  normaliseEmail,
  readSessionToken,
  recordFailure,
  setSessionCookie,
  verifyPassword,
} from "../lib/auth";
import { FIRM_NAME, FIRM_SIGNATURE_TEXT, firmLogoUrl, isEmailConfigured, passwordResetEmailHtml, sendEmail } from "../lib/email";
import { baseUrlFromRequest } from "../lib/googleCalendar";
import { MODULE_KEYS } from "../lib/modules";
import { logger } from "../lib/logger";

// Mounted before the session guard: these are how a session starts and ends.
const authRouter: IRouter = Router();

type UserRow = { id: string; email: string; name: string; passwordHash: string; tokenVersion: number };

const publicUser = (user: { id: string; name: string; email: string }) => ({ id: user.id, name: user.name, email: user.email });

export const isDemoMode = () => process.env.DEMO_MODE === "1";

/** The signed-in account for this request, or null. Checks the token version. */
export async function sessionUser(req: Request): Promise<UserRow | null> {
  const session = readSessionToken((req as Request & { cookies?: Record<string, string> }).cookies?.[SESSION_COOKIE]);
  if (!session) return null;
  const user = await UserModel.findOne({ id: session.userId }).lean<UserRow>();
  if (!user || user.tokenVersion !== session.tokenVersion) return null;
  return user;
}

/**
 * Sign-up is how a firm arrives: every account creates its own workspace and
 * owns it. Only the very first account on a database is different — it takes
 * over the workspace this deployment already holds, so an existing
 * single-practice install keeps its cases instead of starting empty.
 */
async function claimWorkspace(user: { id: string; email: string }): Promise<void> {
  const matching = await MemberModel.findOne({ role: "owner", email: user.email })
    .select("id clerkUserId")
    .lean<{ id: string; clerkUserId: string }>();
  if (matching) {
    const taken = await UserModel.exists({ id: matching.clerkUserId });
    if (!taken) await MemberModel.updateOne({ id: matching.id }, { $set: { clerkUserId: user.id } });
    return;
  }
  const oldest = await MemberModel.findOne({ role: "owner", clerkUserId: { $ne: "local-demo" } })
    .sort({ createdAt: 1 })
    .select("id")
    .lean<{ id: string }>();
  if (oldest) await MemberModel.updateOne({ id: oldest.id }, { $set: { clerkUserId: user.id, email: user.email } });
}

/**
 * Opens a workspace for a firm that signs itself up, with this account as its
 * owner. Everything downstream is already scoped by tenantId, so the new
 * workspace starts with no cases, clients or invoices and cannot see anyone
 * else's.
 */
async function createWorkspace(input: {
  firm: string;
  personName: string;
  userId: string;
  email: string;
}): Promise<{ id: string; name: string }> {
  const org = await OrganizationModel.create({ id: randomUUID(), name: input.firm, isDefault: false });
  await MemberModel.create({
    tenantId: org.id,
    clerkUserId: input.userId,
    name: input.personName,
    email: input.email,
    role: "owner",
    permissions: MODULE_KEYS,
    status: "active",
    lastSeenAt: new Date(),
  });
  return { id: org.id, name: org.name };
}

// ─── Password reset ─────────────────────────────────────────────────────────
// The email carries an opaque token; the row keeps only its SHA-256, a one-hour
// expiry and the last request time (used to throttle repeat sends).
const RESET_TTL_MS = 60 * 60_000;
const RESET_MAX_PER_HOUR = 5;
const RESET_MIN_GAP_MS = 60_000;
const resetRequests = new Map<string, { windowStart: number; count: number; lastAt: number }>();

/** True when this email asked too recently, or too many times this hour. */
function resetThrottled(email: string): boolean {
  const now = Date.now();
  const entry = resetRequests.get(email);
  if (!entry) {
    resetRequests.set(email, { windowStart: now, count: 1, lastAt: now });
    return false;
  }
  if (now - entry.lastAt < RESET_MIN_GAP_MS) return true;
  if (now - entry.windowStart > 60 * 60_000) {
    resetRequests.set(email, { windowStart: now, count: 1, lastAt: now });
    return false;
  }
  if (entry.count >= RESET_MAX_PER_HOUR) return true;
  entry.count += 1;
  entry.lastAt = now;
  return false;
}

const hashResetToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * A local run has no mail provider. It may hand the reset link straight back to
 * the form so the flow can be exercised; a deployment never does.
 */
const devLinksAllowed = () => process.env.NODE_ENV !== "production";

authRouter.get("/auth/status", async (req, res): Promise<void> => {
  if (isDemoMode()) {
    res.json({ demo: true, signedIn: true, user: { id: "local-demo", name: "Avery McLean", email: null }, signupOpen: false, emailReady: false });
    return;
  }
  const user = await sessionUser(req);
  res.json({ demo: false, signedIn: !!user, user: user ? publicUser(user) : null, signupOpen: true, emailReady: isEmailConfigured() || devLinksAllowed() });
});

authRouter.post("/auth/signup", async (req, res): Promise<void> => {
  if (isDemoMode()) {
    res.status(400).json({ error: "This is a demo deployment; there is nothing to sign up for." });
    return;
  }
  const body = (req.body ?? {}) as { name?: unknown; firm?: unknown; email?: unknown; password?: unknown };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const firmInput = typeof body.firm === "string" ? body.firm.trim() : "";
  const email = normaliseEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!name) { res.status(400).json({ error: "Enter your name." }); return; }
  if (!isEmail(email)) { res.status(400).json({ error: "Enter a valid email address." }); return; }
  if (password.length < MIN_PASSWORD) { res.status(400).json({ error: `Use at least ${MIN_PASSWORD} characters for the password.` }); return; }

  // Does this deployment already hold a workspace? Asked before the insert so
  // the first account takes it over and everyone after gets a fresh one.
  const firstAccount = !(await UserModel.exists({}));

  let user: UserRow;
  try {
    const created = await UserModel.create({ id: randomUUID(), email, name, passwordHash: await hashPassword(password), tokenVersion: 0, lastLoginAt: new Date() });
    user = created.toObject() as unknown as UserRow;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      res.status(409).json({ error: "An account with this email already exists. Sign in instead." });
      return;
    }
    throw err;
  }

  if (firstAccount) {
    await claimWorkspace(user);
    setSessionCookie(req, res, user.id, user.tokenVersion);
    res.status(201).json({ user: publicUser(user) });
    return;
  }

  const workspace = await createWorkspace({
    firm: firmInput || `${name.split(/\s+/)[0]}'s practice`,
    personName: name,
    userId: user.id,
    email,
  });
  setSessionCookie(req, res, user.id, user.tokenVersion);
  res.status(201).json({ user: publicUser(user), workspace });
});

authRouter.post("/auth/login", async (req, res): Promise<void> => {
  if (isDemoMode()) { res.json({ user: { id: "local-demo", name: "Avery McLean", email: null } }); return; }
  const body = (req.body ?? {}) as { email?: unknown; password?: unknown };
  const email = normaliseEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) { res.status(400).json({ error: "Enter your email and password." }); return; }
  if (isLockedOut(email)) {
    res.status(429).json({ error: "Too many wrong passwords. Wait 15 minutes, or ask the workspace owner to reset it." });
    return;
  }
  const user = await UserModel.findOne({ email }).lean<UserRow>();
  const good = user ? await verifyPassword(password, user.passwordHash) : false;
  if (!user || !good) {
    recordFailure(email);
    res.status(401).json({ error: "That email and password do not match." });
    return;
  }
  clearFailures(email);
  void UserModel.updateOne({ id: user.id }, { $set: { lastLoginAt: new Date() } }).catch(() => {});
  setSessionCookie(req, res, user.id, user.tokenVersion);
  res.json({ user: publicUser(user) });
});

authRouter.post("/auth/logout", (req, res): void => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.post("/auth/password", async (req, res): Promise<void> => {
  const user = await sessionUser(req);
  if (!user) { res.status(401).json({ error: "Sign in again to change your password." }); return; }
  const body = (req.body ?? {}) as { currentPassword?: unknown; newPassword?: unknown };
  const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const next = typeof body.newPassword === "string" ? body.newPassword : "";
  if (!(await verifyPassword(current, user.passwordHash))) { res.status(400).json({ error: "Your current password is not right." }); return; }
  if (next.length < MIN_PASSWORD) { res.status(400).json({ error: `Use at least ${MIN_PASSWORD} characters for the new password.` }); return; }
  const tokenVersion = user.tokenVersion + 1;
  // Bumping the version signs out every other device that had the old password.
  await UserModel.updateOne({ id: user.id }, { $set: { passwordHash: await hashPassword(next), tokenVersion } });
  setSessionCookie(req, res, user.id, tokenVersion);
  res.json({ ok: true });
});

/**
 * Ask for a reset link. Answers the same way whether or not the address has an
 * account, so the form cannot be used to find out who works here.
 */
authRouter.post("/auth/forgot", async (req, res): Promise<void> => {
  if (isDemoMode()) {
    res.status(400).json({ error: "This is a demo deployment; there are no passwords to reset." });
    return;
  }
  const body = (req.body ?? {}) as { email?: unknown };
  const email = normaliseEmail(body.email);
  if (!isEmail(email)) { res.status(400).json({ error: "Enter a valid email address." }); return; }
  if (!isEmailConfigured() && !devLinksAllowed()) {
    res.status(503).json({
      error: "Password email is not set up on this deployment yet. Ask the workspace owner to add GMAIL_USER and GMAIL_APP_PASSWORD, or to reset your password from the Team page.",
      code: "email_not_configured",
    });
    return;
  }

  const answer = { ok: true, message: `If ${email} has an account, a reset link is on its way. It expires in 60 minutes.` };
  if (resetThrottled(email)) {
    res.status(429).json({ error: "A reset link was just sent to that address. Wait a minute before asking again." });
    return;
  }

  const user = await UserModel.findOne({ email }).select("id name email").lean<{ id: string; name: string; email: string }>();
  if (!user) { res.json(answer); return; }

  const token = randomBytes(32).toString("base64url");
  await UserModel.updateOne(
    { id: user.id },
    { $set: { resetTokenHash: hashResetToken(token), resetTokenExpiresAt: new Date(Date.now() + RESET_TTL_MS), resetRequestedAt: new Date() } },
  );

  const url = `${baseUrlFromRequest(req)}/reset-password?token=${encodeURIComponent(token)}`;
  const sent = await sendEmail({
    to: email,
    subject: `Reset your ${FIRM_NAME} password`,
    html: passwordResetEmailHtml({
      name: user.name,
      url,
      expiresMinutes: RESET_TTL_MS / 60_000,
      logoUrl: firmLogoUrl(baseUrlFromRequest(req)),
    }),
    text: `Hello ${user.name},\n\nChoose a new password here (works once, expires in 60 minutes):\n${url}\n\nIf you did not ask for this, ignore this email.\n\n${FIRM_SIGNATURE_TEXT}`,
  });
  if (!sent.ok) logger.warn({ reason: sent.reason, email }, "password reset email not sent");

  // Local runs have no mail provider; hand the link back so the flow is
  // testable. Never in production — there it would hand out resets.
  const devLink = !sent.ok && devLinksAllowed() ? { resetUrl: url } : {};
  res.json({ ...answer, ...devLink });
});

/** Spend a reset token: set the new password, sign out other devices, sign in. */
authRouter.post("/auth/reset", async (req, res): Promise<void> => {
  if (isDemoMode()) {
    res.status(400).json({ error: "This is a demo deployment; there are no passwords to reset." });
    return;
  }
  const body = (req.body ?? {}) as { token?: unknown; password?: unknown };
  const token = typeof body.token === "string" ? body.token.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!token) { res.status(400).json({ error: "This reset link is incomplete. Ask for a new one." }); return; }
  if (password.length < MIN_PASSWORD) { res.status(400).json({ error: `Use at least ${MIN_PASSWORD} characters for the new password.` }); return; }

  const invalid = { error: "This reset link has expired or was already used. Ask for a new one.", code: "reset_invalid" };
  const user = await UserModel.findOne({ resetTokenHash: hashResetToken(token) })
    .select("id name email tokenVersion resetTokenExpiresAt")
    .lean<{ id: string; name: string; email: string; tokenVersion: number; resetTokenExpiresAt?: Date | null }>();
  if (!user || !user.resetTokenExpiresAt || new Date(user.resetTokenExpiresAt).getTime() <= Date.now()) {
    res.status(400).json(invalid);
    return;
  }

  const tokenVersion = user.tokenVersion + 1;
  await UserModel.updateOne(
    { id: user.id },
    {
      $set: {
        passwordHash: await hashPassword(password),
        tokenVersion,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        resetRequestedAt: null,
        lastLoginAt: new Date(),
      },
    },
  );
  clearFailures(user.email);
  setSessionCookie(req, res, user.id, tokenVersion);
  res.json({ ok: true, user: { id: user.id, name: user.name, email: user.email } });
});

export default authRouter;
