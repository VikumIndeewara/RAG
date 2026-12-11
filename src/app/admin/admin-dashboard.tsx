"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { ExtractionSettings } from "./extraction-settings";

type Metrics = {
  users: number;
  documents: number;
  documentChunks: number;
  conversations: number;
  messages: number;
  attachments: number;
  attachmentChunks: number;
};

type ImportBatch = {
  id: string;
  folderName: string;
  status: string;
  totalFiles: number;
  indexedFiles: number;
  failedFiles: number;
  skippedFiles: number;
  createdAt: string;
  failures: { id: string; filename: string; error: string | null }[];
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
  const [folderLink, setFolderLink] = useState("");
  const [imports, setImports] = useState<ImportBatch[]>([]);
  const [importError, setImportError] = useState("");
  const [startingImport, setStartingImport] = useState(false);
  const [retryingBatch, setRetryingBatch] = useState("");

  const loadImports = useCallback(async () => {
    const response = await fetch("/api/admin/imports", { cache: "no-store" });
    const payload = await response.json() as { batches?: ImportBatch[]; error?: string };
    if (response.status === 401) {
      router.replace("/admin/login");
      throw new Error("Admin sign-in is required.");
    }
    if (!response.ok) throw new Error(payload.error || "Could not load import status.");
    setImports(payload.batches ?? []);
  }, [router]);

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

  useEffect(() => {
    let active = true;
    const refresh = () => loadImports().catch((cause: unknown) => {
      if (active) setImportError(cause instanceof Error ? cause.message : "Could not load import status.");
    });
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [loadImports]);

  async function startImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStartingImport(true);
    setImportError("");
    try {
      const response = await fetch("/api/admin/imports", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ folderLink }),
      });
      const payload = await response.json() as { error?: string };
      if (response.status === 401) { router.replace("/admin/login"); return; }
      if (!response.ok) throw new Error(payload.error || "Could not start the Drive import.");
      setFolderLink("");
      await loadImports();
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : "Could not start the Drive import.");
    } finally {
      setStartingImport(false);
    }
  }

  async function retryFailed(batchId: string) {
    setRetryingBatch(batchId);
    setImportError("");
    try {
      const response = await fetch(`/api/admin/imports/${batchId}/retry`, { method: "POST" });
      const payload = await response.json() as { error?: string };
      if (response.status === 401) { router.replace("/admin/login"); return; }
      if (!response.ok) throw new Error(payload.error || "Could not retry failed PDFs.");
      await loadImports();
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : "Could not retry failed PDFs.");
    } finally {
      setRetryingBatch("");
    }
  }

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
      <ExtractionSettings />
      <section className="admin-import-section" aria-labelledby="bulk-import-title">
        <div><p className="admin-eyebrow">BACKGROUND INDEXING</p><h2 id="bulk-import-title">Import PDFs from Google Drive</h2>
          <p className="admin-description">Paste a shared folder link. PDFs are indexed for all users in the background, three at a time.</p></div>
        <form className="admin-import-form" onSubmit={startImport}>
          <label htmlFor="drive-folder-link">Google Drive folder link</label>
          <div className="admin-import-controls"><input id="drive-folder-link" type="url" required value={folderLink} onChange={(event) => setFolderLink(event.target.value)} placeholder="https://drive.google.com/drive/folders/…" />
            <button className="admin-refresh" type="submit" disabled={startingImport}>{startingImport ? "Starting…" : "Start import"}</button></div>
        </form>
        {importError && <div className="admin-error admin-banner" role="alert">{importError}</div>}
        <div className="admin-import-list" aria-live="polite">
          {imports.length === 0 ? <p className="admin-import-empty">No Drive imports yet.</p> : imports.map((batch) => <article className="admin-import-card" key={batch.id}>
            <div className="admin-import-heading"><div><strong>{batch.folderName}</strong><span>{new Date(batch.createdAt).toLocaleString()}</span></div><span className={`admin-import-status status-${batch.status}`}>{batch.status.replaceAll("_", " ")}</span></div>
            <p className="admin-import-counts">{batch.indexedFiles.toLocaleString()} indexed · {batch.failedFiles.toLocaleString()} failed · {batch.skippedFiles.toLocaleString()} skipped · {batch.totalFiles.toLocaleString()} PDFs found</p>
            {batch.totalFiles > 0 && <progress max={batch.totalFiles} value={batch.indexedFiles + batch.failedFiles + batch.skippedFiles} aria-label={`Processed ${batch.indexedFiles} of ${batch.totalFiles} PDFs`} />}
            {batch.failures.length > 0 && <div className="admin-import-failures"><p>Failed PDFs</p><ul>{batch.failures.map((failure) => <li key={failure.id}><span>{failure.filename}</span><small>{failure.error}</small></li>)}</ul>
              {batch.failedFiles > batch.failures.length && <small>Showing the first {batch.failures.length} failures.</small>}
            </div>}
            {batch.failedFiles > 0 && !["queued", "processing"].includes(batch.status) && <button className="admin-retry-button" type="button" onClick={() => void retryFailed(batch.id)} disabled={retryingBatch === batch.id}>{retryingBatch === batch.id ? "Queueing retry…" : `Retry ${batch.failedFiles} failed PDFs`}</button>}
          </article>)}
        </div>
      </section>
      <p className="admin-footnote">Counts reflect database records and may include content that has not been removed from storage.</p>
    </section>
  </main>;
}
