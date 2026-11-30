import type { NextFunction, Request, Response } from "express";
import { MemberModel, OrganizationModel } from "@workspace/db";
import { getDefaultOrganization } from "../lib/tenancy";

type AuthLike = {
  auth?: unknown;
};

// @clerk/express v2 exposes req.auth as an AuthFn (a function returning the
// AuthObject) — call it. The demo-mode fallback in app.ts sets a plain object
// instead, so handle both shapes.
function resolveSessionClaims(req: Request): Record<string, unknown> {
  const auth = (req as AuthLike).auth;
  const obj =
    typeof auth === "function"
      ? (auth as () => { sessionClaims?: Record<string, unknown> | null } | null)()
      : (auth as { sessionClaims?: Record<string, unknown> | null } | null | undefined);
  return obj?.sessionClaims ?? {};
}

function currentUserId(req: Request): string | null {
  const auth = (req as AuthLike).auth;
  const obj =
    typeof auth === "function"
      ? (auth as () => { userId?: string | null } | null)()
      : (auth as { userId?: string | null } | null | undefined);
  return obj?.userId ?? null;
}

/**
 * Resolves the workspace (tenant) for the current request into
 * res.locals.tenantId:
 * - the workspace named by the Clerk organization claim or the
 *   `x-workspace-id` header, but only for an account that belongs to it
 * - otherwise the workspace this account is a member of, which is how each
 *   firm that signed itself up lands in its own data
 * - the default workspace for a request with no membership yet
 */
export async function tenantContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const claims = resolveSessionClaims(req);
    const claimOrgId =
      (claims as { orgId?: string | null }).orgId ??
      (claims as { o?: { id?: string | null } | null }).o?.id ??
      null;

    const userId = currentUserId(req);
    const candidate = claimOrgId || req.header("x-workspace-id")?.trim() || null;
    if (candidate) {
      const org = await OrganizationModel.findOne({
        $or: [{ id: candidate }, { externalId: candidate }],
      }).lean<{ id: string }>();
      // Naming someone else's workspace must not open it: membership decides.
      const belongs = !userId || userId === "local-demo" || !!(await MemberModel.exists({ tenantId: org?.id, clerkUserId: userId }));
      if (org && belongs) {
        res.locals.tenantId = org.id;
        next();
        return;
      }
    }

    if (userId && userId !== "local-demo") {
      const own = await MemberModel.findOne({ clerkUserId: userId })
        .sort({ createdAt: 1 })
        .lean<{ tenantId: string }>();
      if (own?.tenantId) {
        res.locals.tenantId = own.tenantId;
        next();
        return;
      }
    }

    const fallback = await getDefaultOrganization();
    if (!fallback) {
      res.status(500).json({ error: "No workspace available" });
      return;
    }
    res.locals.tenantId = fallback.id;
    next();
  } catch (err) {
    next(err);
  }
}
