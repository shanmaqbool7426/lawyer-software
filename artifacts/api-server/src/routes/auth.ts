import { Router, type IRouter, type Request } from "express";
import { randomUUID } from "node:crypto";
import { MemberModel, UserModel } from "@workspace/db";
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
 * Who may create an account from the sign-up page. Only the very first one:
 * a fresh install, or the owner of a workspace that predates these accounts
 * (matched by the owner's email). Everyone after that is added by the owner
 * from the Team page, so a stranger who finds the site cannot let themselves in.
 */
async function signupRule(): Promise<{ open: boolean; ownerEmails: string[] }> {
  if (await UserModel.exists({})) return { open: false, ownerEmails: [] };
  const owners = await MemberModel.find({ role: "owner", clerkUserId: { $ne: "local-demo" } }).select("email").lean<{ email?: string | null }[]>();
  return { open: true, ownerEmails: owners.map((o) => normaliseEmail(o.email)).filter(Boolean) };
}

const maskEmail = (email: string) => {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}${"•".repeat(Math.max(1, name.length - 1))}@${domain}`;
};

authRouter.get("/auth/status", async (req, res): Promise<void> => {
  if (isDemoMode()) {
    res.json({ demo: true, signedIn: true, user: { id: "local-demo", name: "Avery McLean", email: null }, signupOpen: false });
    return;
  }
  const [user, rule] = await Promise.all([sessionUser(req), signupRule()]);
  res.json({ demo: false, signedIn: !!user, user: user ? publicUser(user) : null, signupOpen: rule.open });
});

authRouter.post("/auth/signup", async (req, res): Promise<void> => {
  if (isDemoMode()) {
    res.status(400).json({ error: "This is a demo deployment; there is nothing to sign up for." });
    return;
  }
  const body = (req.body ?? {}) as { name?: unknown; email?: unknown; password?: unknown };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = normaliseEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!name) { res.status(400).json({ error: "Enter your name." }); return; }
  if (!isEmail(email)) { res.status(400).json({ error: "Enter a valid email address." }); return; }
  if (password.length < MIN_PASSWORD) { res.status(400).json({ error: `Use at least ${MIN_PASSWORD} characters for the password.` }); return; }

  const rule = await signupRule();
  if (!rule.open) {
    res.status(403).json({ error: "Accounts are created by the workspace owner. Ask them to add you from the Team page — they will give you a password.", code: "signup_closed" });
    return;
  }
  if (rule.ownerEmails.length && !rule.ownerEmails.includes(email)) {
    res.status(403).json({
      error: `This workspace already has an owner. Create the first account with the owner's email (${rule.ownerEmails.map(maskEmail).join(" or ")}).`,
      code: "owner_email_required",
    });
    return;
  }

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
  setSessionCookie(req, res, user.id, user.tokenVersion);
  res.status(201).json({ user: publicUser(user) });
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

export default authRouter;
