"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { SourceLink, SourcePreviewPanel, type PreviewSource } from "@/components/source-preview-panel";
import type { RetrievedChunk } from "@/lib/retrieval/search";
import { ThemeToggle } from "@/components/theme-provider";
import { BrandLogo } from "@/components/brand-logo";
import "./resource-search.css";

const PAGE_SIZE = 10;

function snippetFor(text: string, query: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  const terms = query.toLowerCase().split(/\s+/).filter((term) => term.length > 2);
  const lower = clean.toLowerCase();
  const firstMatch = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0];
  const start = clean.length <= 380 ? 0 : Math.max(0, (firstMatch ?? 0) - 110);
  const end = Math.min(clean.length, start + 380);
  return `${start > 0 ? "…" : ""}${clean.slice(start, end)}${end < clean.length ? "…" : ""}`;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.text();
  try { return JSON.parse(body) as T; }
  catch { throw new Error("The search service returned an invalid response."); }
}

export default function ResourceSearchPage() {
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [results, setResults] = useState<RetrievedChunk[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [previewSource, setPreviewSource] = useState<PreviewSource | null>(null);
  // Same breakpoint as the chat: below it the source preview is a full-screen sheet.
  const [isMobileLayout, setIsMobileLayout] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 768px)");
    const update = () => setIsMobileLayout(query.matches);
    update();
    query.addEventListener("change", update);
    // Focus the search box on desktop only; on touch devices it would pop the keyboard over the page.
    if (!window.matchMedia("(pointer: coarse)").matches) inputRef.current?.focus();
    return () => query.removeEventListener("change", update);
  }, []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = query.trim();
    if (!value || loading) return;
    setLoading(true);
    setError("");
    setSubmittedQuery(value);
    setPage(1);
    setPreviewSource(null);
    // Hide the on-screen keyboard so the results are visible.
    if (window.matchMedia("(pointer: coarse)").matches) inputRef.current?.blur();
    try {
      const response = await fetch("/api/resources/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: value }),
      });
      const payload = await readJson<{ results?: RetrievedChunk[]; error?: string }>(response);
      if (!response.ok) throw new Error(payload.error ?? "Resource search failed.");
      setResults(payload.results ?? []);
    } catch (reason) {
      setResults([]);
      setError(reason instanceof Error ? reason.message : "Resource search is temporarily unavailable.");
    } finally {
      setLoading(false);
    }
  }

  const uniqueDocuments = Array.from(results.reduce((unique, result) => {
    const titleKey = result.source.title.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const documentKey = titleKey || result.source.filename.trim().replace(/\s+/g, " ").toLocaleLowerCase() || result.source.documentId;
    if (!unique.has(documentKey)) unique.set(documentKey, result);
    return unique;
  }, new Map<string, RetrievedChunk>()).values());
  const pageCount = Math.ceil(uniqueDocuments.length / PAGE_SIZE);
  const visibleResults = uniqueDocuments.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return <main className="resource-search-page">
    <header className="resource-search-header" inert={(isMobileLayout && Boolean(previewSource)) || undefined}>
      <Link className="resource-search-brand" href="/" aria-label="SOR Study Assistant home"><BrandLogo /><span>SOR Study Assistant</span></Link>
      <nav aria-label="Breadcrumb"><Link href="/">Workspace</Link><span>/</span><strong>Search resources</strong></nav>
      <div className="resource-search-header-actions"><ThemeToggle /><Link className="resource-back-link" href="/">Back to chat</Link></div>
    </header>

    <div className="resource-search-main" inert={(isMobileLayout && Boolean(previewSource)) || undefined}>
      <div className="resource-search-intro">
        <p className="resource-search-eyebrow">YOUR KNOWLEDGE, AT YOUR FINGERTIPS</p>
        <h1>Search your <em>resources</em></h1>
        <p>Find the passages that matter across your uploaded notes and documents.</p>
      </div>

      <form className="resource-search-form" onSubmit={search}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
        <input ref={inputRef} type="search" enterKeyHint="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search your resources" placeholder="Search a topic, concept, or phrase..." maxLength={2000} />
        <button type="submit" disabled={loading || !query.trim()}>{loading ? "Searching…" : "Search"}</button>
      </form>

      {error && <p className="resource-search-error" role="alert">{error}</p>}
      {loading ? <div className="resource-search-status" role="status"><span className="loading-orb" /> Searching your resources…</div> : submittedQuery && !error ? <section className="resource-search-results" aria-live="polite">
        <div className="resource-results-heading"><div><p className="resource-results-label">SEARCH RESULTS</p><h2>Matches for “{submittedQuery}”</h2></div><span>{uniqueDocuments.length} {uniqueDocuments.length === 1 ? "document" : "documents"}{results.length === 50 ? " · from top 50 matches" : ""}</span></div>
        {uniqueDocuments.length ? <>
          <div className="resource-result-list">{visibleResults.map((result, index) => <article className="resource-result-card" key={result.id}>
            <div className="resource-result-topline"><span className="resource-result-number">{(page - 1) * PAGE_SIZE + index + 1}</span><span className="resource-match-score">{Math.round(result.relevanceScore * 100)}% relevance</span></div>
            <h3>{result.source.title}</h3>
            <p className="resource-result-snippet">{snippetFor(result.text, submittedQuery)}</p>
            {result.source.headingPath.length > 0 && <p className="resource-result-heading-path">{result.source.headingPath.join(" / ")}</p>}
            <div className="resource-result-source"><SourceLink source={result.source} onOpen={setPreviewSource} /></div>
          </article>)}</div>
          {pageCount > 1 && <nav className="resource-pagination" aria-label="Search result pages">
            <button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page === 1}>← Previous</button>
            <span>Page {page} of {pageCount}</span>
            <button type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={page === pageCount}>Next →</button>
          </nav>}
        </> : <div className="resource-empty-state"><span className="resource-empty-icon">⌕</span><h3>No matching passages found</h3><p>Try a broader term or a different phrase.</p></div>}
      </section> : <div className="resource-search-hint"><span>↳</span> Search uses both meaning and keyword matches, ranked by relevance.</div>}
    </div>
    {/* One preview: a side panel on desktop, a full-screen modal sheet on phones. */}
    <SourcePreviewPanel source={previewSource} onClose={() => setPreviewSource(null)} modal={isMobileLayout} />
  </main>;
}
