"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

/** Last-resort error screen for crashes in the root layout; reports them to Sentry. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return <html lang="en">
    <body style={{ display: "grid", minHeight: "100vh", placeItems: "center", margin: 0, fontFamily: "Arial, Helvetica, sans-serif" }}>
      <main style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
        <h1 style={{ fontSize: 22 }}>Something went wrong</h1>
        <p style={{ color: "#666", lineHeight: 1.5 }}>The error has been reported. Try again, or reload the page.</p>
        <button type="button" onClick={reset} style={{ marginTop: 12, padding: "10px 16px", cursor: "pointer" }}>Try again</button>
      </main>
    </body>
  </html>;
}
