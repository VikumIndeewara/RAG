import { cookies } from "next/headers";
import { ADMIN_COOKIE_NAME, adminCookieOptions } from "@/lib/auth/admin-auth";

export async function POST() {
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_COOKIE_NAME, "", { ...adminCookieOptions(), maxAge: 0 });
  return Response.json({ ok: true });
}
