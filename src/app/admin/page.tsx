import type { Metadata } from "next";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AdminDashboard } from "./admin-dashboard";
import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "@/lib/auth/admin-auth";
import "./admin.css";

export const metadata: Metadata = {
  title: "Admin dashboard | SOR Study Assistant",
  robots: { index: false, follow: false },
};

function AdminLoading() {
  return <main className="admin-page"><div className="admin-content admin-loading" role="status">Loading admin dashboard…</div></main>;
}

async function AdminPageContent() {
  await connection();
  const cookieStore = await cookies();
  if (!verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value)) redirect("/admin/login");
  return <AdminDashboard />;
}

export default function AdminPage() {
  return <Suspense fallback={<AdminLoading />}><AdminPageContent /></Suspense>;
}
