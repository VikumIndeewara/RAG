import "server-only";
import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import { serverEnv } from "@/data/serverenv";

export const ADMIN_COOKIE_NAME = "sor-admin-session";
export const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

function constantTimeTextEqual(actual: string, expected: string) {
  const actualHash = createHash("sha256").update(actual).digest();
  const expectedHash = createHash("sha256").update(expected).digest();
  return timingSafeEqual(actualHash, expectedHash) && actual.length === expected.length;
}

function signExpiry(expiry: string) {
  return createHmac("sha256", serverEnv.BETTER_AUTH_SECRET).update(`sor-admin:${expiry}`).digest("hex");
}

export function isAdminConfigured() {
  return Boolean(serverEnv.ADMIN_USERNAME && serverEnv.ADMIN_PASSWORD);
}

export function verifyAdminCredentials(username: string, password: string) {
  const configuredUsername = serverEnv.ADMIN_USERNAME;
  const configuredPassword = serverEnv.ADMIN_PASSWORD;
  if (!configuredUsername || !configuredPassword) return false;
  return constantTimeTextEqual(username, configuredUsername) && constantTimeTextEqual(password, configuredPassword);
}

export function createAdminSessionToken(now = Date.now()) {
  const expiry = String(now + ADMIN_SESSION_SECONDS * 1000);
  return `${expiry}.${signExpiry(expiry)}`;
}

export function verifyAdminSessionToken(token: string | undefined, now = Date.now()) {
  if (!token) return false;
  const separator = token.indexOf(".");
  if (separator < 1) return false;
  const expiry = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (!/^\d{13}$/.test(expiry) || !/^[a-f0-9]{64}$/.test(signature)) return false;
  const expiresAt = Number(expiry);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + (ADMIN_SESSION_SECONDS + 60) * 1000) return false;
  const expected = Buffer.from(signExpiry(expiry), "hex");
  return timingSafeEqual(Buffer.from(signature, "hex"), expected);
}

export function adminCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge: ADMIN_SESSION_SECONDS,
  };
}
