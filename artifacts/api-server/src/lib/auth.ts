import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Request, Response } from "express";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const SESSION_COOKIE = "dl_session";
const SESSION_DAYS = 30;
export const MIN_PASSWORD = 8;

// ─── Passwords ──────────────────────────────────────────────────────────────
// scrypt from Node's standard library: no native module, no extra package.
// Stored as "scrypt$<salt>$<hash>", both base64url.

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, hashB64] = String(stored ?? "").split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64url");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64url"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** A password an owner can read out loud: no 0/O or 1/l. */
export function tempPassword(): string {
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const pick = (source: string, count: number) =>
    Array.from(randomBytes(count), (byte) => source[byte % source.length]).join("");
  return `${pick(upper, 3)}${pick(lower, 5)}${pick(digits, 4)}`;
}

export const normaliseEmail = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");
export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

// ─── Sessions ───────────────────────────────────────────────────────────────
// A signed cookie: "<userId>.<tokenVersion>.<expires>.<signature>". No session
// table, so it works the same on a laptop and in a serverless function.
//
// The signing key is AUTH_SECRET when set. Without it the key is derived from
// DATABASE_URL, which is already a server-only secret (it holds the database
// password) and is stable across deploys, so no extra setting is required.

function signingKey(): Buffer {
  const explicit = process.env.AUTH_SECRET;
  const basis = explicit && explicit.length >= 16 ? explicit : `docketline-session:${process.env.DATABASE_URL ?? "local-dev"}`;
  return createHash("sha256").update(basis).digest();
}

const sign = (payload: string) => createHmac("sha256", signingKey()).update(payload).digest("base64url");

export function createSessionToken(userId: string, tokenVersion: number): string {
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  const payload = `${userId}.${tokenVersion}.${expires}`;
  return `${payload}.${sign(payload)}`;
}

export function readSessionToken(token: string | undefined | null): { userId: string; tokenVersion: number } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [userId, version, expires, signature] = parts;
  const expected = Buffer.from(sign(`${userId}.${version}.${expires}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (!(Number(expires) > Date.now())) return null;
  return { userId, tokenVersion: Number(version) };
}

const isHttps = (req: Request) =>
  req.secure || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() === "https";

export function setSessionCookie(req: Request, res: Response, userId: string, tokenVersion: number): void {
  res.cookie(SESSION_COOKIE, createSessionToken(userId, tokenVersion), {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(req),
    path: "/",
    maxAge: SESSION_DAYS * 86_400_000,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "lax", secure: isHttps(req), path: "/" });
}

// ─── Brute-force brake ──────────────────────────────────────────────────────
// Per email, in memory: ten wrong passwords lock that email for 15 minutes.
// Serverless instances each keep their own count, which still slows guessing.
const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILURES = 10;
const LOCK_MS = 15 * 60_000;

export function isLockedOut(email: string): boolean {
  const entry = failures.get(email);
  if (!entry) return false;
  if (entry.until && entry.until > Date.now()) return true;
  if (entry.until && entry.until <= Date.now()) failures.delete(email);
  return false;
}

export function recordFailure(email: string): void {
  const entry = failures.get(email) ?? { count: 0, until: 0 };
  entry.count += 1;
  if (entry.count >= MAX_FAILURES) {
    entry.until = Date.now() + LOCK_MS;
    entry.count = 0;
  }
  failures.set(email, entry);
}

export const clearFailures = (email: string) => failures.delete(email);
