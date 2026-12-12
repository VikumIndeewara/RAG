import { createPrivateKey } from "node:crypto";

/**
 * Turns the Google service account private key from an environment variable into a valid PEM.
 *
 * Pasting the key into a hosting dashboard often mangles it: surrounding quotes are kept, line
 * breaks become literal "\n" (sometimes double-escaped "\\n"), or become spaces. Node's crypto
 * then fails with the cryptic "error:1E08010C:DECODER routines::unsupported". This accepts all
 * of those forms, and the whole service-account JSON file too, and rebuilds a clean PEM.
 * Only Node's crypto is imported, so it can be unit-tested directly.
 */
export function normalizePrivateKey(raw: string): string {
  let key = raw.trim();

  // The whole downloaded JSON key file was pasted.
  if (key.startsWith("{")) {
    try {
      const parsed = JSON.parse(key) as { private_key?: unknown };
      if (typeof parsed.private_key === "string") key = parsed.private_key.trim();
    } catch { /* not JSON; fall through to the PEM check */ }
  }

  // Surrounding quotes copied along with the value.
  while (key.length > 1 && (key[0] === '"' || key[0] === "'") && key.at(-1) === key[0]) key = key.slice(1, -1).trim();

  // Literal "\n" / "\\n" escapes and Windows line endings.
  key = key.replace(/(\\+)r/g, "").replace(/(\\+)n/g, "\n").replace(/\r/g, "");

  const match = key.match(/-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]*?)-----END (RSA )?PRIVATE KEY-----/);
  if (!match) {
    throw new Error(
      "GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY is not a private key. Paste the \"private_key\" value from the service account's JSON file, starting with -----BEGIN PRIVATE KEY-----.",
    );
  }
  const label = match[1] ? "RSA PRIVATE KEY" : "PRIVATE KEY";
  const body = match[2].replace(/\s+/g, "");
  if (!body || !/^[A-Za-z0-9+/]+=*$/.test(body)) {
    throw new Error("GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY looks damaged (unexpected characters inside the key). Paste it again from the JSON file.");
  }
  const pem = `-----BEGIN ${label}-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END ${label}-----\n`;
  // The markers and characters can look right while the content isn't a key; load it to be sure.
  try {
    createPrivateKey(pem);
  } catch {
    throw new Error("GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY looks damaged (it couldn't be read as a private key). Paste it again from the JSON file.");
  }
  return pem;
}
