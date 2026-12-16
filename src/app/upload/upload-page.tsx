"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth/auth-client";
import { ThemeToggle } from "@/components/theme-provider";
import { BrandLogo } from "@/components/brand-logo";
import { ExtractionBadge } from "@/components/extraction-badge";
import { EXTRACTION_METHOD_INFO, isExtractionMethod, type ExtractionMethod } from "@/lib/processor/extraction-methods";

type UploadState = "idle" | "uploading" | "processing" | "success" | "error";

type UploadedDocument = {
  id: string;
  title: string;
  filename: string;
  pageCount: number | null;
  sectionCount: number;
  extractionMethod: ExtractionMethod | null;
  createdAt: string;
  description: string | null;
};

type UploadFlash = { message: string; extraction: { method: ExtractionMethod; fallbackReason: string | null } | null };

// Carries the success message across the reload that follows an upload.
const FLASH_KEY = "upload-flash";

function readFlash(): UploadFlash | null {
  try {
    const raw = sessionStorage.getItem(FLASH_KEY);
    sessionStorage.removeItem(FLASH_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || !("message" in value) || typeof value.message !== "string") return null;
    const extraction = "extraction" in value && typeof value.extraction === "object" && value.extraction !== null &&
      "method" in value.extraction && isExtractionMethod(value.extraction.method)
      ? {
        method: value.extraction.method,
        fallbackReason: "fallbackReason" in value.extraction && typeof value.extraction.fallbackReason === "string" ? value.extraction.fallbackReason : null,
      }
      : null;
    return { message: value.message, extraction };
  } catch {
    return null;
  }
}

function writeFlash(flash: UploadFlash) {
  try { sessionStorage.setItem(FLASH_KEY, JSON.stringify(flash)); } catch { /* storage unavailable: the reload just loses the message */ }
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

function UploadIcon() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" fill="none" className="upload-icon"><path d="M24 31V8m0 0L15 17m9-9 9 9M9 29v9a3 3 0 0 0 3 3h24a3 3 0 0 0 3-3v-9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export default function UploadPage() {
  const { data: session, isPending } = authClient.useSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<UploadState>("idle");
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [extraction, setExtraction] = useState<{ method: ExtractionMethod; fallbackReason: string | null } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploads, setUploads] = useState<UploadedDocument[] | null>(null);
  const [uploadsError, setUploadsError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [activeMethod, setActiveMethod] = useState<ExtractionMethod | null>(null);
  const signedIn = Boolean(session?.user);

  // Show the result of the upload that triggered the last reload.
  useEffect(() => {
    void Promise.resolve().then(() => {
      const flash = readFlash();
      if (!flash) return;
      setState("success");
      setMessage(flash.message);
      setExtraction(flash.extraction);
    });
  }, []);

  // Load the user's files and which PDF processor new uploads will use.
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    fetch("/api/documents", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as { documents?: UploadedDocument[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? "Your files could not be loaded.");
        if (!cancelled) setUploads(body.documents ?? []);
      })
      .catch((error: unknown) => {
        if (!cancelled) setUploadsError(error instanceof Error ? error.message : "Your files could not be loaded.");
      });
    fetch("/api/upload", { cache: "no-store" })
      .then((response) => response.ok ? response.json() : null)
      .then((body: { extractionMethod?: unknown } | null) => {
        if (!cancelled && isExtractionMethod(body?.extractionMethod)) setActiveMethod(body.extractionMethod);
      })
      .catch(() => { /* the processor note is optional */ });
    return () => { cancelled = true; };
  }, [signedIn]);

  async function deleteUpload(document: UploadedDocument) {
    if (deletingId) return;
    if (!window.confirm(`Delete “${document.filename}”? It will be removed from your workspace and can't be searched any more.`)) return;
    setDeletingId(document.id);
    setUploadsError("");
    try {
      const response = await fetch(`/api/documents/${encodeURIComponent(document.id)}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok && response.status !== 404) throw new Error(body.error ?? "The file could not be deleted.");
      // Keep the button in its "Deleting…" state until the page reloads.
      writeFlash({ message: `${document.filename} was deleted.`, extraction: null });
      window.location.reload();
    } catch (error) {
      setUploadsError(error instanceof Error ? error.message : "The file could not be deleted.");
      setDeletingId(null);
    }
  }

  function chooseFile(candidate?: File) {
    if (!candidate) return;
    setMessage("");
    setProgress(0);
    if (candidate.type !== "application/pdf" || !candidate.name.toLowerCase().endsWith(".pdf")) {
      setFile(null);
      setState("error");
      setMessage("Choose a PDF file to continue.");
      return;
    }
    if (candidate.size > 20 * 1024 * 1024) {
      setFile(null);
      setState("error");
      setMessage("This file is larger than 20 MB. Choose a smaller PDF.");
      return;
    }
    setFile(candidate);
    setState("idle");
  }

  async function uploadFile() {
    if (!file || state === "uploading" || state === "processing") return;
    setState("uploading");
    setProgress(0);
    setMessage("");
    setExtraction(null);
    const formData = new FormData();
    formData.append("file", file);

    try {
      const result = await new Promise<{ response: Response; body: { error?: string; chunkCount?: number; extractionMethod?: unknown; fallbackReason?: unknown } }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/upload");
        xhr.responseType = "json";
        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) setProgress(Math.min(90, Math.round((event.loaded / event.total) * 90)));
        };
        xhr.upload.onload = () => {
          setState("processing");
          setProgress(92);
        };
        xhr.onload = () => resolve({ response: new Response(null, { status: xhr.status }), body: xhr.response ?? {} });
        xhr.onerror = () => reject(new Error("Couldn't reach the upload service. Check your connection and try again."));
        xhr.onabort = () => reject(new Error("The upload was cancelled."));
        xhr.send(formData);
      });
      if (!result.response.ok) throw new Error(result.body.error ?? "Upload failed. Please try again.");
      setProgress(100);
      setState("success");
      const successMessage = `${file.name} is ready. ${result.body.chunkCount ?? 0} searchable sections added.`;
      setMessage(successMessage);
      writeFlash({
        message: successMessage,
        extraction: isExtractionMethod(result.body.extractionMethod)
          ? { method: result.body.extractionMethod, fallbackReason: typeof result.body.fallbackReason === "string" ? result.body.fallbackReason : null }
          : null,
      });
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      window.location.reload();
    } catch (error) {
      setState("error");
      setMessage(error instanceof Error ? error.message : "Upload failed. Please try again.");
    }
  }

  const busy = state === "uploading" || state === "processing";

  return (
    <main className="login-shell upload-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="SOR Study Assistant home"><BrandLogo /><span>SOR Study Assistant</span></Link>
        <div className="site-header-actions"><Link className="auth-back-link" href="/">Back to chat</Link><ThemeToggle /></div>
      </header>

      <section className="upload-card" aria-labelledby="upload-heading">
        <div className="card-kicker"><span className="status-dot" /> YOUR KNOWLEDGE BASE</div>
        {isPending ? (
          <div className="session-loading" role="status" aria-label="Checking your session"><span className="loading-orb" /></div>
        ) : session?.user ? (
          <>
            <p className="eyebrow">ADD A DOCUMENT</p>
            <h1 id="upload-heading">Bring your notes in.</h1>
            <p className="card-description">Upload a PDF and we’ll prepare it for searching in your workspace.</p>

            <button
              type="button"
              className={`drop-zone${dragging ? " is-dragging" : ""}${file ? " has-file" : ""}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0]); }}
              disabled={busy}
              aria-label="Choose or drop a PDF file"
            >
              <span className="upload-icon-wrap"><UploadIcon /></span>
              <span className="drop-title">{file ? file.name : "Drop your PDF here"}</span>
              <span className="drop-subtitle">{file ? `${(file.size / (1024 * 1024)).toFixed(1)} MB · PDF document` : "or click to browse your files"}</span>
            </button>
            <input ref={inputRef} className="visually-hidden" type="file" accept="application/pdf,.pdf" onChange={(event) => chooseFile(event.target.files?.[0])} />

            {busy && (
              <div className="upload-progress" role="status" aria-live="polite">
                <div className="progress-heading"><span>{state === "uploading" ? "Uploading your file" : "Preparing searchable sections"}</span><span>{progress}%</span></div>
                <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
                <p>{state === "uploading" ? "Sending your PDF securely…" : "Reading, embedding, and saving your notes…"}</p>
              </div>
            )}

            {message && <p className={`upload-message ${state}`} role={state === "error" ? "alert" : "status"}>{message}</p>}
            {state === "success" && extraction && <p className="upload-extraction">
              <ExtractionBadge method={extraction.method} /> Read with {EXTRACTION_METHOD_INFO[extraction.method].label}: {EXTRACTION_METHOD_INFO[extraction.method].description}
              {extraction.fallbackReason && <small> Docling wasn&apos;t available, so pypdf was used. {extraction.fallbackReason}</small>}
            </p>}

            <button className="upload-submit" type="button" onClick={uploadFile} disabled={!file || busy}>
              {state === "uploading" ? "Uploading…" : state === "processing" ? "Preparing your notes…" : "Upload PDF"}
              {!busy && <span aria-hidden="true">↗</span>}
            </button>
            <p className="upload-footnote">PDF files only · up to 20 MB</p>

            <ul className="upload-notes" aria-label="Before you upload">
              <li><strong>Handwritten notes aren&apos;t supported.</strong> Upload typed or digitally created PDFs; handwriting won&apos;t be read correctly.</li>
              {activeMethod && <li>
                PDFs are currently processed with <ExtractionBadge method={activeMethod} /> {EXTRACTION_METHOD_INFO[activeMethod].label} ({EXTRACTION_METHOD_INFO[activeMethod].summary.toLowerCase()}).
                {activeMethod !== "docling" && <> If you need higher-quality output (headings, tables, scanned pages), ask an admin to activate the Docling processor.</>}
              </li>}
            </ul>

            <section className="uploaded-files" aria-labelledby="uploaded-files-heading">
              <div className="uploaded-files-heading">
                <h2 id="uploaded-files-heading">Your uploaded files</h2>
                {uploads && <span>{uploads.length} {uploads.length === 1 ? "file" : "files"}</span>}
              </div>
              {uploadsError && <p className="upload-message error" role="alert">{uploadsError}</p>}
              {uploads === null ? (
                !uploadsError && <p className="uploaded-files-empty" role="status">Loading your files…</p>
              ) : uploads.length === 0 ? (
                <p className="uploaded-files-empty">No files yet. Upload a PDF above to get started.</p>
              ) : (
                <ul className="uploaded-file-list">
                  {uploads.map((document) => (
                    <li className="uploaded-file" key={document.id}>
                      <div className="uploaded-file-body">
                        <p className="uploaded-file-name" title={document.filename}>{document.filename}</p>
                        <p className="uploaded-file-description">{document.description ?? "No readable text was found in this file."}</p>
                        <p className="uploaded-file-meta">
                          {document.pageCount !== null && <span>{document.pageCount} {document.pageCount === 1 ? "page" : "pages"}</span>}
                          <span>{document.sectionCount} {document.sectionCount === 1 ? "section" : "sections"}</span>
                          <span>{dateFormat.format(new Date(document.createdAt))}</span>
                          <ExtractionBadge method={document.extractionMethod} />
                        </p>
                      </div>
                      <button
                        type="button"
                        className="uploaded-file-delete"
                        onClick={() => deleteUpload(document)}
                        disabled={deletingId !== null || busy}
                        aria-label={`Delete ${document.filename}`}
                      >
                        {deletingId === document.id ? "Deleting…" : "Delete"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : (
          <div className="upload-locked">
            <p className="eyebrow">SIGN IN REQUIRED</p>
            <h1 id="upload-heading">Your notes, in one place.</h1>
            <p className="card-description">Sign in to add documents to your searchable workspace.</p>
            <Link className="upload-submit upload-link" href="/">Go to sign in <span aria-hidden="true">↗</span></Link>
          </div>
        )}
      </section>

      <footer className="site-footer"><span>SOR Study Assistant</span><span className="footer-status"><span className="status-dot" /> Private workspace</span></footer>
    </main>
  );
}
