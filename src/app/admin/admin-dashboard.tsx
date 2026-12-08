"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";

type Metrics = {
  users: number;
  documents: number;
  documentChunks: number;
  conversations: number;
  messages: number;
  attachments: number;
  attachmentChunks: number;
};

const cards: { key: keyof Metrics; label: string; detail: string }[] = [
  { key: "users", label: "Users", detail: "Registered accounts" },
  { key: "documents", label: "Resources", detail: "Workspace PDFs" },
  { key: "documentChunks", label: "Resource chunks", detail: "Searchable passages" },
  { key: "conversations", label: "Conversations", detail: "Saved chat threads" },
  { key: "messages", label: "Messages", detail: "Stored chat messages" },
  { key: "attachments", label: "Attachments", detail: "Chat PDFs and images" },
  { key: "attachmentChunks", label: "Attachment chunks", detail: "Passages from chat PDFs" },
];

export function AdminDashboard() {
  const router = useRouter();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [updatedAt, setUpdatedAt] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);

  const fetchOverview = useCallback(async () => {
      const response = await fetch("/api/admin/overview", { cache: "no-store" });
      const payload = await response.json() as { metrics?: Metrics; generatedAt?: string; error?: string };
      if (response.status === 401) {
        router.replace("/admin/login");
        throw new Error("Admin sign-in is required.");
      }
      if (!response.ok || !payload.metrics) throw new Error(payload.error || "Could not load dashboard data.");
      return payload;
  }, [router]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const payload = await fetchOverview();
      setMetrics(payload.metrics!);
      setUpdatedAt(payload.generatedAt || "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load dashboard data.");
    } finally {
      setLoading(false);
    }
  }, [fetchOverview]);

  useEffect(() => {
    let active = true;
    fetchOverview().then((payload) => {
      if (!active) return;
      setMetrics(payload.metrics!);
      setUpdatedAt(payload.generatedAt || "");
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load dashboard data.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [fetchOverview]);

  async function signOut() {
    setSigningOut(true);
    await fetch("/api/admin/logout", { method: "POST" });
    router.replace("/admin/login");
  }

  return <main className="admin-page">
    <header className="admin-header">
      <Link className="admin-brand" href="/" aria-label="SOR Study Assistant home"><BrandLogo /><span>SOR Study Assistant</span></Link>
      <div className="admin-header-actions"><span className="admin-status"><span />Admin session</span><button className="admin-logout" type="button" onClick={signOut} disabled={signingOut}>{signingOut ? "Signing out…" : "Sign out"}</button></div>
    </header>
    <section className="admin-content">
      <div className="admin-title-row"><div><p className="admin-eyebrow">ADMINISTRATION</p><h1>Dashboard</h1><p className="admin-description">A live overview of stored application activity.</p></div><button className="admin-refresh" type="button" onClick={() => void loadOverview()} disabled={loading}>{loading ? "Refreshing…" : "Refresh data"}</button></div>
      {error && <div className="admin-error admin-banner" role="alert">{error}</div>}
      {loading && !metrics ? <div className="admin-loading" role="status">Loading dashboard data…</div> : <div className="admin-metric-grid">
        {cards.map((card) => <article className="admin-metric-card" key={card.key}><p>{card.label}</p><strong>{metrics?.[card.key].toLocaleString() ?? "—"}</strong><span>{card.detail}</span></article>)}
      </div>}
      {updatedAt && <p className="admin-updated">Updated {new Date(updatedAt).toLocaleString()}</p>}
      <p className="admin-footnote">Counts reflect database records and may include content that has not been removed from storage.</p>
    </section>
  </main>;
}
