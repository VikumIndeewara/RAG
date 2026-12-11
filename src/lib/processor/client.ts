import { serverEnv } from "@/data/serverenv";

export const PROCESSOR_TOKEN_HEADER = "x-processor-token";

/** Calls the internal PDF processor service, attaching the shared-secret header. */
export function processorFetch(path: `/${string}`, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (serverEnv.PDF_PROCESSOR_TOKEN) {
    headers.set(PROCESSOR_TOKEN_HEADER, serverEnv.PDF_PROCESSOR_TOKEN);
  }
  return fetch(`${serverEnv.PDF_PROCESSOR_URL.replace(/\/+$/, "")}${path}`, {
    cache: "no-store",
    ...init,
    headers,
    // Never follow redirects: fetch would forward the token header to the new host.
    redirect: "error",
  });
}
