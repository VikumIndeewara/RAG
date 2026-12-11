import { serverEnv } from "@/data/serverenv";

export const PROCESSOR_TOKEN_HEADER = "x-processor-token";

/**
 * Calls a PDF processor, attaching the shared-secret header. Defaults to the
 * always-on processor (PDF_PROCESSOR_URL); pass baseUrl to call the Docling one.
 */
export function processorFetch(path: `/${string}`, init: RequestInit = {}, baseUrl: string = serverEnv.PDF_PROCESSOR_URL) {
  const headers = new Headers(init.headers);
  if (serverEnv.PDF_PROCESSOR_TOKEN) {
    headers.set(PROCESSOR_TOKEN_HEADER, serverEnv.PDF_PROCESSOR_TOKEN);
  }
  return fetch(`${baseUrl.replace(/\/+$/, "")}${path}`, {
    cache: "no-store",
    ...init,
    headers,
    // Never follow redirects: fetch would forward the token header to the new host.
    redirect: "error",
  });
}
