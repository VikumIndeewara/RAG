import "server-only";
import { createSign } from "node:crypto";
import { serverEnv } from "@/data/serverenv";
import { normalizePrivateKey } from "./private-key";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
let cachedToken: { value: string; expiresAt: number } | null = null;

export type DrivePdf = { id: string; name: string; mimeType: string };
export type DriveFolder = { id: string; name: string };

const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

export function getDriveFolderId(folderLink: string): string | null {
  try {
    const url = new URL(folderLink);
    if (!["drive.google.com", "www.drive.google.com"].includes(url.hostname)) return null;
    const id = url.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/)?.[1];
    return id ?? url.searchParams.get("id");
  } catch { return null; }
}

function encodeBase64Url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const email = serverEnv.GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL;
  const rawKey = serverEnv.GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!email || !rawKey) throw new Error("Google Drive service account credentials are not configured.");
  const privateKey = normalizePrivateKey(rawKey);

  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = encodeBase64Url(JSON.stringify({
    iss: email, scope: DRIVE_SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(privateKey, "base64url")}`;
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    cache: "no-store",
  });
  if (!response.ok) throw Object.assign(new Error(`Google Drive authentication failed (${response.status}).`), { status: response.status });
  const payload = await response.json() as { access_token?: string; expires_in?: number };
  if (!payload.access_token) throw new Error("Google Drive authentication returned no access token.");
  cachedToken = { value: payload.access_token, expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000 };
  return payload.access_token;
}

export async function getDriveFolderName(folderId: string): Promise<string> {
  const token = await getAccessToken();
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType`, {
    headers: { authorization: `Bearer ${token}` }, cache: "no-store",
  });
  if (!response.ok) throw Object.assign(new Error(`Could not access the Drive folder (${response.status}).`), { status: response.status });
  const folder = await response.json() as { name?: string; mimeType?: string };
  if (folder.mimeType !== "application/vnd.google-apps.folder") throw new Error("The link must point to a Google Drive folder.");
  return folder.name ?? "Google Drive folder";
}

/**
 * One page of a folder's direct children: its PDFs and its subfolders, in a single query.
 * Shortcuts (application/vnd.google-apps.shortcut) aren't matched, so they're skipped: they
 * can point outside the shared folder or back up the tree.
 */
export async function listDriveFolderPage(folderId: string, pageToken?: string): Promise<{ pdfs: DrivePdf[]; folders: DriveFolder[]; nextPageToken?: string }> {
  const token = await getAccessToken();
  const params = new URLSearchParams({
    q: `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false and (mimeType = 'application/pdf' or mimeType = '${FOLDER_MIME_TYPE}')`,
    fields: "nextPageToken,files(id,name,mimeType)", pageSize: "1000", orderBy: "folder,name",
    supportsAllDrives: "true", includeItemsFromAllDrives: "true",
  });
  if (pageToken) params.set("pageToken", pageToken);
  const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
    headers: { authorization: `Bearer ${token}` }, cache: "no-store",
  });
  if (!response.ok) throw Object.assign(new Error(`Google Drive could not list the folder (${response.status}).`), { status: response.status });
  const payload = await response.json() as { files?: DrivePdf[]; nextPageToken?: string };
  const files = payload.files ?? [];
  return {
    pdfs: files.filter((file) => file.mimeType === "application/pdf"),
    folders: files.filter((file) => file.mimeType === FOLDER_MIME_TYPE).map(({ id, name }) => ({ id, name })),
    nextPageToken: payload.nextPageToken,
  };
}

export async function downloadDrivePdf(fileId: string): Promise<Buffer> {
  const token = await getAccessToken();
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`, {
    headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw Object.assign(new Error(`Google Drive could not download the PDF (${response.status}).`), { status: response.status });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 20 * 1024 * 1024) throw new Error("PDF exceeds 20 MB limit.");
  if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("Drive file is not a valid PDF.");
  return bytes;
}
