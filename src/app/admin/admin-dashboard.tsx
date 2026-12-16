"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { ExtractionSettings } from "./extraction-settings";
import { LibrarySummaries } from "./library-summaries";
import { DeleteButton, RecordsDialog } from "./admin-records";

type Metrics = {
  users: number;
  documents: number;
  documentChunks: number;
  conversations: number;
  messages: number;
  attachments: number;
  attachmentChunks: number;
};

type Storage = { usedBytes: number; limitBytes: number; fileBytes: number };

// At this share of the allowance, plan the move of stored files to object storage.
const STORAGE_WARNING_SHARE = 0.7;
const STORAGE_CRITICAL_SHARE = 0.9;

function formatBytes(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(bytes >= 100 * 1024 ** 2 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function StorageMeter({ storage }: { storage: Storage }) {
  const share = storage.limitBytes > 0 ? storage.usedBytes / storage.limitBytes : 0;
  const level = share >= STORAGE_CRITICAL_SHARE ? "critical" : share >= STORAGE_WARNING_SHARE ? "warning" : "ok";
  const percent = Math.min(100, share * 100);
  return <section className={`admin-storage admin-storage-${level}`} aria-labelledby="storage-title">
    <div className="admin-storage-heading">
      <p id="storage-title">Database storage</p>
      <strong>{formatBytes(storage.usedBytes)} <span>of {formatBytes(storage.limitBytes)} · {percent < 1 ? "<1" : Math.round(percent)}%</span></strong>
    </div>
    <div className="admin-storage-track" role="meter" aria-labelledby="storage-title" aria-valuemin={0} aria-valuemax={storage.limitBytes} aria-valuenow={storage.usedBytes} aria-valuetext={`${formatBytes(storage.usedBytes)} of ${formatBytes(storage.limitBytes)}`}>
      <i style={{ width: `${Math.max(percent, 0.5)}%` }} />
    </div>
    <p className="admin-storage-note">
      Stored PDFs and images take {formatBytes(storage.fileBytes)}.{" "}
      {level === "ok" ? `Plenty of room. At ${STORAGE_WARNING_SHARE * 100}%, plan to move stored files to object storage.`
        : level === "warning" ? "Storage is filling up. Plan to move stored files to object storage soon."
          : "Storage is nearly full. New uploads may fail once the limit is reached; move stored files to object storage now."}
    </p>
  </section>;
}

type ImportBatch = {
  id: string;
  folderName: string;
  status: string;
  totalFiles: number;
  indexedFiles: number;
  failedFiles: number;
  skippedFiles: number;
  createdAt: string;
  scanNote: string | null;
  quotaNotice: string | null;
  failures: { id: string; filename: string; folderPath: string | null; error: string | null }[];
};

const RUNNING_STATUSES = ["queued", "processing", "pausing"];

const cards: { key: keyof Metrics; label: string; detail: string }[] = [
  { key: "users", label: "Users", detail: "Registered accounts" },
  { key: "documents", label: "Resources", detail: "Workspace PDFs" },
  { key: "documentChunks", label: "Resource chunks", detail: "Searchable passages" },
  { key: "conversations", label: "Conversations", detail: "Saved chat threads" },
];

export function AdminDashboard() {
  const router = useRouter();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [storage, setStorage] = useState<Storage | null>(null);
  // Which record list is open in the pop-up window: clicking Users or Resources opens it.
  const [openPanel, setOpenPanel] = useState<"users" | "documents" | null>(null);
  const [updatedAt, setUpdatedAt] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [folderLink, setFolderLink] = useState("");
  const [imports, setImports] = useState<ImportBatch[]>([]);
  const [importError, setImportError] = useState("");
  const [startingImport, setStartingImport] = useState(false);
  // Busy batch action, e.g. "retry:<id>", "pause:<id>" or "resume:<id>".
  const [batchAction, setBatchAction] = useState("");
  // Accordion state the admin set; batches not in it fall back to openByDefault.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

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
      const payload = await response.json() as { metrics?: Metrics; storage?: Storage; generatedAt?: string; error?: string };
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
      setStorage(payload.storage ?? null);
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
      setStorage(payload.storage ?? null);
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

  async function runBatchAction(action: "retry" | "pause" | "resume", batchId: string) {
    const fallback = { retry: "Could not retry failed PDFs.", pause: "Could not pause the import.", resume: "Could not resume the import." }[action];
    setBatchAction(`${action}:${batchId}`);
    setImportError("");
    try {
      const response = await fetch(`/api/admin/imports/${batchId}/${action}`, { method: "POST" });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (response.status === 401) { router.replace("/admin/login"); return; }
      if (!response.ok) throw new Error(payload.error || fallback);
      await loadImports();
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : fallback);
    } finally {
      setBatchAction("");
    }
  }

  async function deleteFailedFile(batchId: string, fileId: string) {
    setImportError("");
    try {
      const response = await fetch(`/api/admin/imports/${batchId}/files/${fileId}`, { method: "DELETE" });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (response.status === 401) { router.replace("/admin/login"); return; }
      if (!response.ok) throw new Error(payload.error || "Could not delete the failed PDF.");
      await loadImports();
    } catch (cause) {
      setImportError(cause instanceof Error ? cause.message : "Could not delete the failed PDF.");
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
        {cards.map((card) => {
          const panel = card.key === "users" ? "users" : card.key === "documents" ? "documents" : null;
          const body = <><p>{card.label}</p><strong>{metrics?.[card.key].toLocaleString() ?? "—"}</strong><span>{card.detail}</span></>;
          if (!panel) return <article className="admin-metric-card" key={card.key}>{body}</article>;
          return <button className="admin-metric-card is-clickable" type="button" key={card.key} aria-haspopup="dialog" onClick={() => setOpenPanel(panel)}>
            {body}<em>View and manage ↗</em>
          </button>;
        })}
      </div>}
      <RecordsDialog panel={openPanel} onClose={() => setOpenPanel(null)} onChanged={() => void loadOverview()} />
      {storage && <StorageMeter storage={storage} />}
      {updatedAt && <p className="admin-updated">Updated {new Date(updatedAt).toLocaleString()}</p>}
      <ExtractionSettings />
      <LibrarySummaries />
      <section className="admin-import-section" aria-labelledby="bulk-import-title">
        <div><p className="admin-eyebrow">BACKGROUND INDEXING</p><h2 id="bulk-import-title">Import PDFs from Google Drive</h2>
          <p className="admin-description">Paste a shared folder link. PDFs in it and its subfolders (up to 5 levels deep, at most 500 PDFs per import) are indexed for all users in the background, three at a time.</p></div>
        <form className="admin-import-form" onSubmit={startImport}>
          <label htmlFor="drive-folder-link">Google Drive folder link</label>
          <div className="admin-import-controls"><input id="drive-folder-link" type="url" required value={folderLink} onChange={(event) => setFolderLink(event.target.value)} placeholder="https://drive.google.com/drive/folders/…" />
            <button className="admin-refresh" type="submit" disabled={startingImport}>{startingImport ? "Starting…" : "Start import"}</button></div>
        </form>
        {importError && <div className="admin-error admin-banner" role="alert">{importError}</div>}
        <div className="admin-import-list" aria-live="polite">
          {imports.length === 0 ? <p className="admin-import-empty">No Drive imports yet.</p> : imports.map((batch, index) => {
            const running = RUNNING_STATUSES.includes(batch.status);
            const openByDefault = running || batch.status === "paused" || index === 0;
            const processed = batch.indexedFiles + batch.failedFiles + batch.skippedFiles;
            const busy = batchAction.endsWith(`:${batch.id}`);
            const canPause = ["queued", "processing"].includes(batch.status);
            // Shown while running (with a Pause button) and on a batch paused for the quota.
            const showQuotaNotice = Boolean(batch.quotaNotice) && (canPause || ["pausing", "paused"].includes(batch.status));
            return <details className="admin-import-card" key={batch.id} open={expanded[batch.id] ?? openByDefault}
              onToggle={(event) => { const open = event.currentTarget.open; setExpanded((current) => current[batch.id] === open ? current : { ...current, [batch.id]: open }); }}>
              <summary className="admin-import-heading">
                <div><strong>{batch.folderName}</strong><span>{new Date(batch.createdAt).toLocaleString()} · {processed.toLocaleString()} of {batch.totalFiles.toLocaleString()} processed{batch.failedFiles > 0 ? ` · ${batch.failedFiles.toLocaleString()} failed` : ""}</span></div>
                <span className="admin-import-badges">{showQuotaNotice && canPause && <span className="admin-import-status status-rate-limited">rate limited</span>}<span className={`admin-import-status status-${batch.status}`}>{batch.status.replaceAll("_", " ")}</span></span>
              </summary>
              <div className="admin-import-body">
                <p className="admin-import-counts">{batch.indexedFiles.toLocaleString()} indexed · {batch.failedFiles.toLocaleString()} failed · {batch.skippedFiles.toLocaleString()} skipped · {batch.totalFiles.toLocaleString()} PDFs found</p>
                {batch.scanNote && <p className="admin-import-note" role="note">{batch.scanNote}</p>}
                {showQuotaNotice && <div className="admin-import-quota" role="alert">
                  <p><strong>Embedding limit reached.</strong> {batch.quotaNotice}</p>
                  {canPause && <button className="admin-retry-button" type="button" onClick={() => void runBatchAction("pause", batch.id)} disabled={busy}>{busy ? "Pausing…" : "Pause import now"}</button>}
                </div>}
                {batch.totalFiles > 0 && <progress max={batch.totalFiles} value={processed} aria-label={`Processed ${processed} of ${batch.totalFiles} PDFs`} />}
                {batch.status === "pausing" && <p className="admin-import-hint">Finishing the PDFs already being indexed, then pausing.</p>}
                {batch.status === "paused" && <p className="admin-import-hint">Paused. {Math.max(0, batch.totalFiles - processed).toLocaleString()} PDFs are waiting; resume to continue where it stopped.</p>}
                {batch.failures.length > 0 && <div className="admin-import-failures"><p>Failed PDFs</p><ul>{batch.failures.map((failure) => <li key={failure.id}>
                  <div><span>{failure.folderPath ? <><span className="admin-import-path">{failure.folderPath.replaceAll("/", " / ")} / </span>{failure.filename}</> : failure.filename}</span><small>{failure.error}</small></div>
                  {!running && <DeleteButton label="Delete" warning={`Delete the import record for ${failure.filename} and its failed document entry? Retry will no longer include it.`} onConfirm={() => deleteFailedFile(batch.id, failure.id)} />}
                </li>)}</ul>
                  {batch.failedFiles > batch.failures.length && <small>Showing the first {batch.failures.length} failures.</small>}
                </div>}
                <div className="admin-import-actions">
                  {canPause && !showQuotaNotice && <button className="admin-retry-button" type="button" onClick={() => void runBatchAction("pause", batch.id)} disabled={busy}>{busy ? "Pausing…" : "Pause import"}</button>}
                  {batch.status === "paused" && <button className="admin-retry-button" type="button" onClick={() => void runBatchAction("resume", batch.id)} disabled={busy}>{busy ? "Resuming…" : "Resume import"}</button>}
                  {batch.failedFiles > 0 && !running && <button className="admin-retry-button" type="button" onClick={() => void runBatchAction("retry", batch.id)} disabled={busy}>{batchAction === `retry:${batch.id}` ? "Queueing retry…" : `Retry ${batch.failedFiles} failed PDFs`}</button>}
                </div>
              </div>
            </details>;
          })}
        </div>
      </section>
      <p className="admin-footnote">Counts reflect database records and may include content that has not been removed from storage.</p>
    </section>
  </main>;
}
