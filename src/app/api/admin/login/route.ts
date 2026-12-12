import { cookies } from "next/headers";
import { ADMIN_COOKIE_NAME, adminCookieOptions, createAdminSessionToken, isAdminConfigured, verifyAdminCredentials } from "@/lib/auth/admin-auth";
import { checkRateLimit, rateLimitResponse } from "@/lib/rateLimit/rate-limit";

export async function POST(request: Request) {
  if (!isAdminConfigured()) {
    return Response.json({ error: "Admin access is not configured on this server." }, { status: 503 });
  }

  // Counted per IP address before the password is checked, so guesses are capped.
  const rateLimit = await checkRateLimit("admin_login", null, request.headers);
  if (!rateLimit.allowed) return rateLimitResponse(rateLimit.retryAfterSeconds, "Too many sign-in attempts.");

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Enter a username and password." }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || !("username" in payload) || !("password" in payload)) {
    return Response.json({ error: "Enter a username and password." }, { status: 400 });
  }

  const { username, password } = payload as { username: unknown; password: unknown };
  if (typeof username !== "string" || typeof password !== "string" || username.length > 200 || password.length > 200) {
    return Response.json({ error: "Enter a username and password." }, { status: 400 });
  }
  if (!verifyAdminCredentials(username, password)) {
    return Response.json({ error: "The username or password is incorrect." }, { status: 401 });
  }

  const cookieStore = await cookies();
  cookieStore.set(ADMIN_COOKIE_NAME, createAdminSessionToken(), adminCookieOptions());
  return Response.json({ ok: true });
}
