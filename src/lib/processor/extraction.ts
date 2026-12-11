import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/app/db/db";
import { appSettings } from "@/app/db/schemas/app-settings-schema";
import { serverEnv } from "@/data/serverenv";
import { processorFetch } from "./client";
import { isExtractionMethod, type ExtractionMethod } from "./extraction-methods";
import {
  chooseExtractionMethod,
  type ExtractionChoice,
  type ExtractionSettings,
  type ProcessorStatus,
} from "./extraction-rules";

export { chooseExtractionMethod, type ExtractionSettings, type ProcessorStatus };

/*
 * Two PDF processors share one API:
 * - pypdf:   always on, at PDF_PROCESSOR_URL (e.g. Render). Also serves embeddings.
 * - Docling: optional, at an admin-set URL (e.g. a tunnel to a local computer).
 * Admins pick the preferred method. When Docling is preferred but unreachable,
 * PDFs are processed with pypdf instead.
 */

const SETTINGS_KEY = "pdf_extraction";
const HEALTH_TIMEOUT_MS = 5_000;
// Gateway errors from a tunnel or proxy whose Docling origin has gone away or
// timed out (Cloudflare uses 524 when the origin takes longer than ~100 s).
const DOCLING_GONE_STATUSES = new Set([502, 503, 504, 524, 530]);

const DEFAULT_SETTINGS: ExtractionSettings = { preferredMethod: "pypdf", doclingUrl: null };

export async function getExtractionSettings(): Promise<ExtractionSettings> {
  try {
    const [row] = await db.select({ value: appSettings.value }).from(appSettings)
      .where(eq(appSettings.key, SETTINGS_KEY)).limit(1);
    const value = row?.value as Partial<Record<keyof ExtractionSettings, unknown>> | undefined;
    return {
      preferredMethod: isExtractionMethod(value?.preferredMethod) ? value.preferredMethod : DEFAULT_SETTINGS.preferredMethod,
      doclingUrl: typeof value?.doclingUrl === "string" && value.doclingUrl ? value.doclingUrl : null,
    };
  } catch (error) {
    // Keep uploads working (with pypdf) if the settings table is missing or unreadable.
    console.error("Could not read PDF extraction settings:", error instanceof Error ? error.message : error);
    return DEFAULT_SETTINGS;
  }
}

export async function saveExtractionSettings(settings: ExtractionSettings) {
  const updatedAt = new Date();
  await db.insert(appSettings).values({ key: SETTINGS_KEY, value: settings, updatedAt })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: settings, updatedAt } });
}

/** Calls a processor's health endpoint and reports which extractor it runs. */
export async function checkProcessor(baseUrl: string): Promise<ProcessorStatus> {
  try {
    const response = await processorFetch("/", { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) }, baseUrl);
    if (!response.ok) return { online: false, extractor: null, error: `Responded with HTTP ${response.status}.` };
    const payload: unknown = await response.json().catch(() => null);
    const extractor = typeof payload === "object" && payload !== null && "extractor" in payload && isExtractionMethod(payload.extractor)
      ? payload.extractor
      : null;
    return { online: true, extractor, error: extractor ? null : "This server doesn't report which extractor it runs." };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { online: false, extractor: null, error: timedOut ? "Didn't respond within 5 seconds." : "Couldn't connect." };
  }
}

export type ExtractionTarget = ExtractionChoice & { baseUrl: string };

/** Picks the processor for the next PDF, checking that the Docling server is online. */
export async function resolveExtractionTarget(): Promise<ExtractionTarget> {
  const settings = await getExtractionSettings();
  const doclingStatus = settings.preferredMethod === "docling" && settings.doclingUrl
    ? await checkProcessor(settings.doclingUrl)
    : null;
  const choice = chooseExtractionMethod(settings, doclingStatus);
  const baseUrl = choice.method === "docling" && settings.doclingUrl ? settings.doclingUrl : serverEnv.PDF_PROCESSOR_URL;
  return { ...choice, baseUrl };
}

export type PdfProcessorRun = {
  response: Response;
  payload: unknown;
  /** The extractor that produced the response, as reported by the processor. */
  method: ExtractionMethod;
  /** Why pypdf was used although Docling is preferred, or null. */
  fallbackReason: string | null;
};

/**
 * Sends a PDF to the selected processor. If the Docling server disappears
 * mid-request (connection error or gateway error), retries once with pypdf.
 * Throws if the pypdf processor can't be reached.
 */
export async function runPdfProcessor(
  path: "/process-pdf" | "/extract-pdf",
  file: Blob,
  filename: string,
  timeoutMs = 180_000,
): Promise<PdfProcessorRun> {
  const target = await resolveExtractionTarget();
  const send = (baseUrl: string) => {
    const form = new FormData();
    form.append("file", file, filename);
    return processorFetch(path, { method: "POST", body: form, signal: AbortSignal.timeout(timeoutMs) }, baseUrl);
  };

  let method = target.method;
  let fallbackReason = target.fallbackReason;
  let response: Response | null = null;
  if (target.method === "docling") {
    try {
      response = await send(target.baseUrl);
    } catch (error) {
      // A slow conversion is not a reason to start over with another extractor.
      if (error instanceof Error && error.name === "TimeoutError") throw error;
    }
    if (!response || DOCLING_GONE_STATUSES.has(response.status)) {
      response = null;
      method = "pypdf";
      fallbackReason = "The Docling server stopped responding while processing this PDF.";
    }
  }
  response ??= await send(serverEnv.PDF_PROCESSOR_URL);

  const payload: unknown = await response.json().catch(() => null);
  const reported = typeof payload === "object" && payload !== null && "extractor" in payload ? payload.extractor : null;
  return { response, payload, method: isExtractionMethod(reported) ? reported : method, fallbackReason };
}
