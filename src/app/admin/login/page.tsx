import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AdminLogin } from "../admin-login";
import { ADMIN_COOKIE_NAME, isAdminConfigured, verifyAdminSessionToken } from "@/lib/auth/admin-auth";
import "../admin.css";

export const metadata: Metadata = {
  title: "Admin sign in | SOR Study Assistant",
  robots: { index: false, follow: false },
};

function AdminLoginLoading() {
  return <main className="admin-auth-shell"><section className="admin-auth-card" role="status">Loading admin sign in…</section></main>;
}

async function AdminLoginPageContent() {
  await connection();
  const cookieStore = await cookies();
  if (verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value)) redirect("/admin");
  return <AdminLogin configured={isAdminConfigured()} />;
}

export default function AdminLoginPage() {
  return <Suspense fallback={<AdminLoginLoading />}><AdminLoginPageContent /></Suspense>;
}
