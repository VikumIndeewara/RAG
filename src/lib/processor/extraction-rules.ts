/** Pure rules for choosing a PDF extractor. No database or network access, so they are unit-tested. */
import type { ExtractionMethod } from "./extraction-methods";

export type ExtractionSettings = { preferredMethod: ExtractionMethod; doclingUrl: string | null };
export type ProcessorStatus = { online: boolean; extractor: ExtractionMethod | null; error: string | null };
export type ExtractionChoice = { method: ExtractionMethod; fallbackReason: string | null };

/**
 * The fallback rule: Docling when it's preferred and its server is online and
 * running Docling, otherwise pypdf. doclingStatus is null when no URL is set.
 */
export function chooseExtractionMethod(settings: ExtractionSettings, doclingStatus: ProcessorStatus | null): ExtractionChoice {
  if (settings.preferredMethod !== "docling") return { method: "pypdf", fallbackReason: null };
  if (!settings.doclingUrl || !doclingStatus) return { method: "pypdf", fallbackReason: "No Docling server URL is set." };
  if (!doclingStatus.online) return { method: "pypdf", fallbackReason: `The Docling server is offline: ${doclingStatus.error}` };
  if (doclingStatus.extractor !== "docling") {
    return { method: "pypdf", fallbackReason: "The Docling URL points to a server that isn't running Docling." };
  }
  return { method: "docling", fallbackReason: null };
}

/**
 * Validates an admin-entered Docling URL and returns it without a trailing
 * slash. Plain http:// is accepted only when allowHttp is true (development).
 */
export function normalizeDoclingUrl(input: string, allowHttp: boolean): { url: string } | { error: string } {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { error: "Enter a full URL, such as https://example.trycloudflare.com." };
  }
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) {
    return { error: "The Docling URL must start with https://." };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { error: "Enter only the server address, without a username, password, query or #fragment." };
  }
  return { url: `${url.origin}${url.pathname.replace(/\/+$/, "")}` };
}
