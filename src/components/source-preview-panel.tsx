"use client";

import { useEffect, useRef, useState } from "react";
import { ExtractionBadge } from "@/components/extraction-badge";
import { EXTRACTION_METHOD_INFO, type ExtractionMethod } from "@/lib/processor/extraction-methods";

export type PreviewSource = {
  documentId: string;
  title: string;
  filename: string;
  pageStart: number | null;
  pageEnd: number | null;
  sourceUrl: string | null;
  hasSourceFile: boolean;
  extractionMethod?: ExtractionMethod | null;
};

function isStoredPdf(source: PreviewSource) {
  return source.hasSourceFile && (!getSafeWebUrl(source.sourceUrl) || isGoogleDriveFileUrl(source.sourceUrl));
}

/**
 * Phones and tablets can't show a PDF inside the preview panel: iOS draws only
 * the first page as a flat image and Android has no embedded viewer. On touch
 * devices a stored PDF opens in a new tab instead, in the device's own viewer.
 * Call from a click handler (so it isn't blocked as a pop-up). Returns true when
 * it opened the PDF, false when the caller should show the preview panel.
 */
export function openPdfInNewTabOnTouch(source: PreviewSource): boolean {
  if (!isStoredPdf(source) || !window.matchMedia("(pointer: coarse)").matches) return false;
  const pageFragment = source.pageStart ? `#page=${source.pageStart}` : "";
  window.open(`/api/documents/${encodeURIComponent(source.documentId)}/file${pageFragment}`, "_blank", "noopener");
  return true;
}

export function SourceLink({ source, onOpen }: { source: PreviewSource; onOpen: (source: PreviewSource) => void }) {
  const pageLabel = source.pageStart
    ? `Page ${source.pageStart}${source.pageEnd && source.pageEnd !== source.pageStart ? `-${source.pageEnd}` : ""}`
    : null;

  return <button className="source-open-link" type="button" onClick={() => { if (!openPdfInNewTabOnTouch(source)) onOpen(source); }}>
    <span className="source-open-title">{source.title}</span>
    <span className="source-open-meta">{source.filename}{pageLabel ? ` · ${pageLabel}` : ""} <ExtractionBadge method={source.extractionMethod} /></span>
    <span className="source-open-action">Preview source ↗</span>
  </button>;
}

/**
 * Desktop: a non-modal side panel. Phones (`modal`): a full-screen sheet that
 * behaves as a dialog. Focus moves to its close button and returns to where it
 * was on close; the page renders the chat behind it `inert`.
 */
export function SourcePreviewPanel({ source, onClose, modal = false }: { source: PreviewSource | null; onClose: () => void; modal?: boolean }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const isOpen = Boolean(source);

  useEffect(() => {
    if (!isOpen || !modal) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    // Next frame: the content behind becomes inert in this same commit, and the browser's
    // focus fix-up for that would otherwise override an immediate focus() call.
    const frame = requestAnimationFrame(() => closeRef.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      previouslyFocused?.focus?.();
    };
  }, [isOpen, modal]);

  const [loadedPreviewKey, setLoadedPreviewKey] = useState<string | null>(null);

  useEffect(() => {
    if (!source) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [source, onClose]);

  if (!source) return null;

  const webUrl = getSafeWebUrl(source.sourceUrl);
  const isDriveFile = source.hasSourceFile && isGoogleDriveFileUrl(source.sourceUrl);
  const isWebPage = Boolean(webUrl) && !isDriveFile;
  const pageFragment = source.pageStart ? `#page=${source.pageStart}&zoom=page-fit` : "";
  const fileUrl = `/api/documents/${encodeURIComponent(source.documentId)}/file`;
  const previewAvailable = isWebPage || source.hasSourceFile;
  const previewKey = `${source.documentId}:${source.sourceUrl ?? "pdf"}:${source.hasSourceFile}`;
  const isLoading = previewAvailable && loadedPreviewKey !== previewKey;

  return <aside className="source-preview-panel" aria-labelledby="source-preview-title" role={modal ? "dialog" : undefined} aria-modal={modal || undefined}>
      <header className="source-panel-header">
        <div className="source-panel-heading">
          <span className="source-panel-eyebrow">SOURCE PREVIEW</span>
          <h2 id="source-preview-title">{source.title}</h2>
          <p>{source.filename}{source.pageStart ? ` · page ${source.pageStart}${source.pageEnd && source.pageEnd !== source.pageStart ? `–${source.pageEnd}` : ""}` : ""}</p>
          {source.extractionMethod && <p className="source-panel-extraction"><ExtractionBadge method={source.extractionMethod} /> {EXTRACTION_METHOD_INFO[source.extractionMethod].description}</p>}
        </div>
        <button ref={closeRef} className="source-panel-close" type="button" aria-label="Close source preview" onClick={onClose}>×</button>
      </header>

      <div className="source-panel-actions">
        {isWebPage ? <a className="source-download-button" href={webUrl ?? undefined} target="_blank" rel="noopener noreferrer">Open web page -&gt;</a> : source.hasSourceFile ? <a className="source-download-button" href={`${fileUrl}?download=1`}>Download PDF</a> : null}
      </div>

      <div className="source-preview-content">
        {isLoading && previewAvailable && (isWebPage ? <div className="source-preview-loading" role="status"><span className="source-preview-spinner" /><span>Loading preview...</span></div> : <PdfPreviewSkeleton />)}
        {isWebPage ? <iframe key={source.documentId} className={`source-preview-frame${isLoading ? " is-loading" : ""}`} src={webUrl ?? undefined} loading="lazy" title={`Web page preview: ${source.title}`} referrerPolicy="no-referrer" onLoad={() => setLoadedPreviewKey(previewKey)} /> : source.hasSourceFile ? <iframe key={source.documentId} className={`source-preview-frame${isLoading ? " is-loading" : ""}`} src={`${fileUrl}${pageFragment}`} loading="lazy" title={`PDF preview: ${source.title}`} onLoad={() => setLoadedPreviewKey(previewKey)} /> : <div className="source-preview-unavailable"><strong>PDF preview isn’t available yet</strong><p>This file was uploaded before preview storage was enabled. Re-upload it to preview or download the original PDF.</p></div>}
      </div>
      {isWebPage && <p className="source-panel-note">If this site blocks embedded previews, open the page in a new tab.</p>}
  </aside>;
}

export function PdfPreviewSkeleton() {
  return <div className="pdf-preview-skeleton" role="status" aria-label="Loading PDF preview">
    <div className="pdf-skeleton-toolbar"><i /><i /><i /><span /><i /><i /></div>
    <div className="pdf-skeleton-page">
      <i className="pdf-skeleton-heading" />
      <i /><i /><i /><i className="pdf-skeleton-short" />
      <i className="pdf-skeleton-equation" />
      <i /><i /><i className="pdf-skeleton-short" />
      <i className="pdf-skeleton-subheading" />
      <i /><i /><i className="pdf-skeleton-short" />
    </div>
  </div>;
}

function getSafeWebUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function isGoogleDriveFileUrl(value: string | null) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.hostname === "drive.google.com" && /\/file\/d\//.test(url.pathname);
  } catch {
    return false;
  }
}
