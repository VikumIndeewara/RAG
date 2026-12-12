import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";
import { normalizePrivateKey } from "./private-key.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });

/** The real use: sign a JWT the way google-drive.ts does. Throws on a bad key. */
function signsOk(key) {
  const signer = createSign("RSA-SHA256");
  signer.update("header.claim");
  return signer.sign(key, "base64url").length > 0;
}

describe("normalizePrivateKey", () => {
  const forms = {
    "a clean PEM": pem,
    "literal \\n escapes (one line)": pem.replace(/\n/g, "\\n"),
    "double-escaped \\\\n": pem.replace(/\n/g, "\\\\n"),
    "surrounded by double quotes": `"${pem.replace(/\n/g, "\\n")}"`,
    "surrounded by single quotes": `'${pem}'`,
    "line breaks turned into spaces": pem.replace(/\n/g, " "),
    "Windows line endings": pem.replace(/\n/g, "\r\n"),
    "escaped \\r\\n": pem.replace(/\n/g, "\\r\\n"),
    "the whole JSON key file": JSON.stringify({ type: "service_account", private_key: pem, client_email: "x@y.iam.gserviceaccount.com" }),
    "extra whitespace around it": `\n   ${pem}   \n`,
  };

  for (const [name, value] of Object.entries(forms)) {
    it(`accepts ${name}`, () => {
      const out = normalizePrivateKey(value);
      assert.ok(signsOk(out));
    });
  }

  it("the mangled form really fails without it", () => {
    assert.throws(() => signsOk(`"${pem.replace(/\n/g, "\\n")}"`));
  });

  it("explains a value that isn't a key", () => {
    assert.throws(() => normalizePrivateKey("my-secret"), /is not a private key/);
  });

  it("explains a key whose content isn't a real key", () => {
    assert.throws(() => normalizePrivateKey("-----BEGIN PRIVATE KEY-----\nAQID\n-----END PRIVATE KEY-----"), /couldn't be read as a private key/);
  });

  it("explains a truncated key", () => {
    const truncated = pem.split("\n").slice(0, 8).join("\n") + "\n-----END PRIVATE KEY-----";
    assert.throws(() => normalizePrivateKey(truncated), /GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY looks damaged/);
  });

  it("explains a damaged key", () => {
    assert.throws(() => normalizePrivateKey("-----BEGIN PRIVATE KEY-----\nabc$%^\n-----END PRIVATE KEY-----"), /looks damaged/);
  });
});
