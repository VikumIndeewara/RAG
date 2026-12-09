import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { getOwnedPdfMetadata, getOwnedPdfRange } from "@/lib/storage/pdf-storage";

type RouteContext = { params: Promise<{ documentId: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to view this file." }, { status: 401 });

  const { documentId } = await params;
  const document = await getOwnedPdfMetadata(documentId, session.user.id);

  if (!document) return Response.json({ error: "File not found." }, { status: 404 });
  if (document.byteLength === null) return Response.json({ error: "The original file is not available. Re-upload this PDF to preview or download it." }, { status: 404 });

  const size = document.byteLength;
  const disposition = new URL(request.url).searchParams.get("download") === "1" ? "attachment" : "inline";
  const filename = encodeURIComponent(document.filename).replace(/['()]/g, escapeCharacter);
  const etag = `"${document.documentId}-${size}-${document.createdAt.getTime()}"`;
  const baseHeaders = {
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=300, must-revalidate",
    "content-disposition": `${disposition}; filename*=UTF-8''${filename}`,
    "content-type": "application/pdf",
    etag,
    vary: "Cookie",
    "x-content-type-options": "nosniff",
  };

  if (request.headers.get("if-none-match")?.split(",").some((value) => value.trim() === etag || value.trim() === "*")) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  const rangeHeader = request.headers.get("range");
  const ifRange = request.headers.get("if-range");
  const canUseRange = Boolean(rangeHeader && (!ifRange || ifRange === etag));
  const range = canUseRange && rangeHeader ? parseRange(rangeHeader, size) : null;

  if (canUseRange && !range) {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, "content-range": `bytes */${size}` },
    });
  }

  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  const body = await getOwnedPdfRange(documentId, session.user.id, start, end - start + 1);
  if (!body) return Response.json({ error: "The original file is not available." }, { status: 404 });

  return new Response(new Uint8Array(body), {
    status: range ? 206 : 200,
    headers: {
      ...baseHeaders,
      "content-length": String(body.byteLength),
      ...(range ? { "content-range": `bytes ${range.start}-${range.end}/${size}` } : {}),
    },
  });
}

function parseRange(header: string, size: number): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;

  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  let end = match[2] && match[1] ? Number(match[2]) : size - 1;
  if (!match[1] && match[2]) end = size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return null;
  end = Math.min(end, size - 1);
  return { start, end };
}

function escapeCharacter(character: string) {
  return `%${character.charCodeAt(0).toString(16).toUpperCase()}`;
}
