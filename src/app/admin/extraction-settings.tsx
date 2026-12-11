"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { EXTRACTION_METHOD_INFO, EXTRACTION_METHODS, type ExtractionMethod } from "@/lib/processor/extraction-methods";

type ProcessorStatus = { url: string; online: boolean; extractor: ExtractionMethod | null; error: string | null };
type ExtractionState = {
  settings: { preferredMethod: ExtractionMethod; doclingUrl: string | null };
  active: { method: ExtractionMethod; fallbackReason: string | null };
  processors: { pypdf: ProcessorStatus; docling: ProcessorStatus | null };
  checkedAt: string;
};

/** Admin panel for choosing how new PDFs are extracted and chunked. */
export function ExtractionSettings() {
  const router = useRouter();
  const [state, setState] = useState<ExtractionState | null>(null);
  const [preferredMethod, setPreferredMethod] = useState<ExtractionMethod>("pypdf");
  const [doclingUrl, setDoclingUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);

  const applyState = useCallback((next: ExtractionState) => {
    setState(next);
    setPreferredMethod(next.settings.preferredMethod);
    setDoclingUrl(next.settings.doclingUrl ?? "");
  }, []);

  const request = useCallback(async (init?: RequestInit) => {
    const response = await fetch("/api/admin/extraction", { cache: "no-store", ...init });
    const payload = await response.json().catch(() => ({})) as ExtractionState & { error?: string };
    if (response.status === 401) {
      router.replace("/admin/login");
      throw new Error("Admin sign-in is required.");
    }
    if (!response.ok) throw new Error(payload.error || "Could not load the extraction settings.");
    return payload;
  }, [router]);

  const checkStatus = useCallback(async () => {
    setChecking(true);
    setError("");
    setNotice("");
    try {
      applyState(await request());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not check the PDF processors.");
    } finally {
      setChecking(false);
    }
  }, [applyState, request]);

  useEffect(() => {
    let active = true;
    request().then((next) => { if (active) applyState(next); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load the extraction settings."); })
      .finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [applyState, request]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const next = await request({
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ preferredMethod, doclingUrl: doclingUrl.trim() || null }),
      });
      applyState(next);
      setNotice("Saved. New PDFs will use the method shown above.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the extraction settings.");
    } finally {
      setSaving(false);
    }
  }

  const activeInfo = state ? EXTRACTION_METHOD_INFO[state.active.method] : null;

  return <section className="admin-import-section" aria-labelledby="extraction-title">
    <div>
      <p className="admin-eyebrow">PDF EXTRACTION</p>
      <h2 id="extraction-title">Chunking method</h2>
      <p className="admin-description">Choose how new uploads, chat PDFs and Drive imports are read. If you choose Docling and its server is offline, PDFs are read with pypdf instead. Already indexed PDFs keep their current method.</p>
    </div>

    {state && activeInfo && <div className={`admin-extraction-active${state.active.fallbackReason ? " is-fallback" : ""}`} role="status">
      <span>New PDFs use</span><strong>{activeInfo.label}</strong><span>· {activeInfo.summary}</span>
      {state.active.fallbackReason && <small>Falling back to pypdf. {state.active.fallbackReason}</small>}
    </div>}

    {state && <div className="admin-processor-grid">
      {EXTRACTION_METHODS.map((method) => {
        const processor = state.processors[method];
        const info = EXTRACTION_METHOD_INFO[method];
        const status = !processor ? "Not set up" : !processor.online ? "Offline" : processor.extractor !== method ? "Wrong extractor" : "Online";
        return <article className="admin-import-card" key={method}>
          <div className="admin-import-heading">
            <div><strong>{info.label}</strong><span>{processor?.url ?? "No server URL set"}</span></div>
            <span className={`admin-import-status ${status === "Online" ? "status-completed" : processor ? "status-failed" : ""}`}>{status}</span>
          </div>
          <p className="admin-import-counts">{info.description}</p>
          {processor?.error && <small className="admin-error">{processor.error}</small>}
        </article>;
      })}
    </div>}

    <form className="admin-import-form admin-extraction-form" onSubmit={save}>
      <fieldset>
        <legend>Preferred method</legend>
        {EXTRACTION_METHODS.map((method) => <label className="admin-extraction-option" key={method}>
          <input type="radio" name="preferred-method" value={method} checked={preferredMethod === method} onChange={() => setPreferredMethod(method)} />
          <span><strong>{EXTRACTION_METHOD_INFO[method].label}</strong> {method === "docling" ? "(when the local server is online)" : "(always available)"}</span>
        </label>)}
      </fieldset>
      <label htmlFor="docling-url">Docling server URL</label>
      <div className="admin-import-controls">
        <input id="docling-url" type="url" value={doclingUrl} onChange={(event) => setDoclingUrl(event.target.value)} placeholder="https://your-tunnel.trycloudflare.com" />
        <button className="admin-refresh" type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        <button className="admin-retry-button admin-check-button" type="button" onClick={() => void checkStatus()} disabled={checking}>{checking ? "Checking…" : "Check status"}</button>
      </div>
      <small className="admin-extraction-hint">A quick Cloudflare tunnel gets a new URL each time it starts. Paste the new one here and save.</small>
    </form>

    {error && <div className="admin-error admin-banner" role="alert">{error}</div>}
    {notice && <p className="admin-extraction-notice" role="status">{notice}</p>}
    {state && <p className="admin-updated">Checked {new Date(state.checkedAt).toLocaleString()}</p>}
  </section>;
}
