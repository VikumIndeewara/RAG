import { cookies } from "next/headers";
import { serverEnv } from "@/data/serverenv";
import { ADMIN_COOKIE_NAME, verifyAdminSessionToken } from "@/lib/auth/admin-auth";
import {
  checkProcessor,
  chooseExtractionMethod,
  getExtractionSettings,
  saveExtractionSettings,
  type ExtractionSettings,
} from "@/lib/processor/extraction";
import { isExtractionMethod } from "@/lib/processor/extraction-methods";
import { normalizeDoclingUrl } from "@/lib/processor/extraction-rules";

async function isAdmin() {
  const cookieStore = await cookies();
  return verifyAdminSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value);
}

/** Current settings plus a live health check of both processors. */
async function extractionState(settings: ExtractionSettings) {
  const [pypdf, docling] = await Promise.all([
    checkProcessor(serverEnv.PDF_PROCESSOR_URL),
    settings.doclingUrl ? checkProcessor(settings.doclingUrl) : Promise.resolve(null),
  ]);
  return {
    settings,
    // What the next uploaded PDF would use.
    active: chooseExtractionMethod(settings, docling),
    processors: {
      pypdf: { url: serverEnv.PDF_PROCESSOR_URL, ...pypdf },
      docling: settings.doclingUrl && docling ? { url: settings.doclingUrl, ...docling } : null,
    },
    checkedAt: new Date().toISOString(),
  };
}

export async function GET() {
  if (!await isAdmin()) return Response.json({ error: "Admin sign-in is required." }, { status: 401 });
  const settings = await getExtractionSettings();
  return Response.json(await extractionState(settings), { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: Request) {
  if (!await isAdmin()) return Response.json({ error: "Admin sign-in is required." }, { status: 401 });

  const payload: unknown = await request.json().catch(() => null);
  if (typeof payload !== "object" || payload === null || !("preferredMethod" in payload) || !isExtractionMethod(payload.preferredMethod)) {
    return Response.json({ error: "Choose Docling or pypdf." }, { status: 400 });
  }
  const rawUrl = "doclingUrl" in payload ? payload.doclingUrl : null;
  if (rawUrl !== null && rawUrl !== undefined && (typeof rawUrl !== "string" || rawUrl.length > 500)) {
    return Response.json({ error: "Enter a valid Docling server URL." }, { status: 400 });
  }

  let doclingUrl: string | null = null;
  if (typeof rawUrl === "string" && rawUrl.trim()) {
    const normalized = normalizeDoclingUrl(rawUrl, process.env.NODE_ENV !== "production");
    if ("error" in normalized) return Response.json({ error: normalized.error }, { status: 400 });
    doclingUrl = normalized.url;
  }
  if (payload.preferredMethod === "docling" && !doclingUrl) {
    return Response.json({ error: "Enter the Docling server URL before choosing Docling." }, { status: 400 });
  }

  const settings: ExtractionSettings = { preferredMethod: payload.preferredMethod, doclingUrl };
  try {
    await saveExtractionSettings(settings);
  } catch (error) {
    console.error("Saving PDF extraction settings failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "The settings could not be saved. Has the database migration been run?" }, { status: 503 });
  }
  return Response.json(await extractionState(settings));
}
