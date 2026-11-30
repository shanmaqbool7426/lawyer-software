import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import { MemberModel, UserModel } from "@workspace/db";
import { hashPassword, tempPassword } from "../lib/auth";
import { isModuleKey, MODULES, MODULE_KEYS } from "../lib/modules";
import {
  currentMember,
  permissionsPayload,
  requireOwner,
} from "../middlewares/membership";

const router: IRouter = Router();

type MemberRow = {
  id: string;
  clerkUserId: string;
  name: string;
  email: string | null;
  role: "owner" | "staff";
  permissions: string[];
  status: "active" | "disabled";
  createdBy: string | null;
  lastSeenAt: Date | null;
  createdAt: Date;
};

function tenantOf(res: { locals: Record<string, unknown> }): string {
  return String(res.locals.tenantId ?? "");
}

function view(row: MemberRow) {
  return {
    id: row.id,
    name: row.name,
    email: row.email ?? null,
    role: row.role,
    permissions: row.permissions ?? [],
    status: row.status,
    lastSeenAt: row.lastSeenAt ?? null,
    createdAt: row.createdAt,
  };
}

function cleanPermissions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (isModuleKey(entry)) seen.add(entry);
  }
  // Stable order so the UI never shows the same set in two different orders.
  return MODULE_KEYS.filter((key) => seen.has(key));
}

// ─── Who am I ────────────────────────────────────────────────────────────────
// The SPA calls this once to know which sidebar entries to draw.
router.get("/me", (_req, res): void => {
  const member = currentMember(res);
  res.json(permissionsPayload(member));
});

// ─── Team list (owner only) ──────────────────────────────────────────────────
router.get("/team", requireOwner, async (_req, res): Promise<void> => {
  const rows = await MemberModel.find({ tenantId: tenantOf(res) })
    .sort({ role: 1, createdAt: 1 })
    .lean<MemberRow[]>();
  res.json({
    members: rows.map(view),
    modules: MODULES,
  });
});

// ─── Add an employee ─────────────────────────────────────────────────────────
router.post("/team", requireOwner, async (req, res): Promise<void> => {
  const body = req.body as { name?: unknown; email?: unknown; permissions?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const permissions = cleanPermissions(body?.permissions);

  if (!name) {
    res.status(400).json({ error: "Enter the person's name." });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ error: "Enter a valid email address." });
    return;
  }

  const tenantId = tenantOf(res);
  const owner = currentMember(res);
  const duplicate = await MemberModel.findOne({ tenantId, email }).lean<MemberRow>();
  if (duplicate) {
    res.status(409).json({ error: `${name} is already on the team.` });
    return;
  }

  // An existing login (someone already on another workspace) is linked rather
  // than duplicated; anyone new gets a one-time password to read out to them.
  let clerkUserId: string;
  let password: string | null = null;
  const existing = await UserModel.findOne({ email }).select("id").lean<{ id: string }>();
  if (existing) {
    clerkUserId = existing.id;
  } else {
    password = tempPassword();
    const created = await UserModel.create({
      id: randomUUID(),
      email,
      name,
      passwordHash: await hashPassword(password),
      tokenVersion: 0,
      createdByTenant: tenantId,
    });
    clerkUserId = created.id;
  }

  const alreadyMember = await MemberModel.findOne({ tenantId, clerkUserId }).lean<MemberRow>();
  if (alreadyMember) {
    res.status(409).json({ error: "That login is already part of this workspace." });
    return;
  }

  const row = await MemberModel.create({
    tenantId,
    clerkUserId,
    name,
    email,
    role: "staff",
    permissions,
    status: "active",
    createdBy: owner.id,
  });

  res.status(201).json({ member: view(row.toObject() as MemberRow), password });
});

// ─── Edit a member: name, modules, access ────────────────────────────────────
router.patch("/team/:id", requireOwner, async (req, res): Promise<void> => {
  const row = await MemberModel.findOne({ tenantId: tenantOf(res), id: req.params.id }).lean<MemberRow>();
  if (!row) {
    res.status(404).json({ error: "Team member not found" });
    return;
  }
  if (row.role === "owner") {
    res.status(400).json({ error: "The owner keeps every module. Add a separate account for a limited employee." });
    return;
  }

  const body = req.body as { name?: unknown; permissions?: unknown; status?: unknown } | null;
  const update: Record<string, unknown> = {};

  if (typeof body?.name === "string" && body.name.trim() && body.name.trim() !== row.name) {
    update.name = body.name.trim();
  }
  if (body && body.permissions !== undefined) {
    update.permissions = cleanPermissions(body.permissions);
  }
  if (body?.status === "active" || body?.status === "disabled") {
    update.status = body.status;
  }

  if (Object.keys(update).length === 0) {
    res.json({ member: view(row) });
    return;
  }

  const saved = await MemberModel.findOneAndUpdate(
    { tenantId: tenantOf(res), id: row.id },
    update,
    { new: true },
  ).lean<MemberRow>();
  res.json({ member: view(saved as MemberRow) });
});

// ─── Remove a member ─────────────────────────────────────────────────────────
// The login itself is kept so the same person can be re-added later; only the
// workspace membership is withdrawn.
router.delete("/team/:id", requireOwner, async (req, res): Promise<void> => {
  const row = await MemberModel.findOne({ tenantId: tenantOf(res), id: req.params.id }).lean<MemberRow>();
  if (!row) {
    res.status(404).json({ error: "Team member not found" });
    return;
  }
  if (row.role === "owner") {
    res.status(400).json({ error: "The workspace owner cannot be removed." });
    return;
  }
  if (row.id === currentMember(res).id) {
    res.status(400).json({ error: "You cannot remove your own account." });
    return;
  }
  await MemberModel.deleteOne({ tenantId: tenantOf(res), id: row.id });
  res.json({ ok: true });
});

// ─── Give a member a fresh password ──────────────────────────────────────────
router.post("/team/:id/password", requireOwner, async (req, res): Promise<void> => {
  const row = await MemberModel.findOne({ tenantId: tenantOf(res), id: req.params.id }).lean<MemberRow>();
  if (!row) {
    res.status(404).json({ error: "Team member not found" });
    return;
  }
  // The login is found by id, or by email for a member added before built-in
  // accounts (their id is an old Clerk one). Without either, one is made now.
  let user = await UserModel.findOne({ id: row.clerkUserId }).lean<{ id: string; createdByTenant?: string | null; tokenVersion: number }>();
  if (!user && row.email) {
    user = await UserModel.findOne({ email: row.email }).lean();
  }
  // A login made by another workspace, or the person's own sign-up, is theirs:
  // resetting it here would let one owner take over someone else's account.
  if (user && user.createdByTenant !== tenantOf(res)) {
    res.status(409).json({ error: `${row.name} manages their own password. They can change it after signing in, or use the password they set up.` });
    return;
  }
  if (!user && !row.email) {
    res.status(400).json({ error: "Add an email for this person before giving them a password." });
    return;
  }
  const password = tempPassword();
  const passwordHash = await hashPassword(password);
  if (user) {
    // Bumping the version signs them out everywhere the old password was used.
    await UserModel.updateOne({ id: user.id }, { $set: { passwordHash }, $inc: { tokenVersion: 1 } });
  } else {
    user = (await UserModel.create({ id: randomUUID(), email: row.email!, name: row.name, passwordHash, tokenVersion: 0, createdByTenant: tenantOf(res) })).toObject() as never;
  }
  if (row.clerkUserId !== user!.id) {
    await MemberModel.updateOne({ id: row.id }, { $set: { clerkUserId: user!.id } });
  }
  res.json({ password });
});

export default router;
