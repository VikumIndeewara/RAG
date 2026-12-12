import "server-only";
import { cookies } from "next/headers";
import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "@/lib/auth/admin-auth";

/** True when the request carries a valid admin session cookie. */
export async function isAdminRequest() {
  const cookieStore = await cookies();
  return verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value);
}

export const adminRequiredResponse = () => Response.json({ error: "Admin sign-in is required." }, { status: 401 });
