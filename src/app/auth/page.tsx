"use client";

import Link from "next/link";
import { useState } from "react";
import { authClient } from "@/lib/auth/auth-client";
import { ThemeToggle } from "@/components/theme-provider";
import { BrandLogo } from "@/components/brand-logo";

type Provider = "google" | "github";

function ProviderIcon({ provider }: { provider: Provider }) {
  return provider === "google" ? (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.4 17.6 9.5 24 9.5Z" /><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.2-.4-4.7H24v9h12.4c-.6 2.9-2.3 5.4-4.8 7.1l7.7 6c4.5-4.2 6.8-10.2 6.8-17.4Z" /><path fill="#FBBC05" d="M10.4 28.7a14.5 14.5 0 0 1 0-9.4l-7.8-6.1a24 24 0 0 0 0 21.6l7.8-6.1Z" /><path fill="#34A853" d="M24 48c6.5 0 12-2.1 16-6.1l-7.7-6c-2.1 1.4-4.8 2.3-8.3 2.3-6.4 0-11.7-3.9-13.6-9.3l-7.8 6.1C6.5 42.6 14.6 48 24 48Z" /></svg>
  ) : (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 fill-current"><path d="M12 .9a11.1 11.1 0 0 0-3.5 21.6c.6.1.8-.3.8-.6v-2.1c-3.1.7-3.8-1.3-3.8-1.3-.5-1.3-1.2-1.6-1.2-1.6-1-.7.1-.7.1-.7 1.1.1 1.7 1.1 1.7 1.1 1 .1.7 2.5 3.3 1.8.1-.7.4-1.2.7-1.5-2.5-.3-5.1-1.2-5.1-5.5 0-1.2.4-2.2 1.1-3-.1-.3-.5-1.4.1-2.9 0 0 .9-.3 3 1.1a10.4 10.4 0 0 1 5.5 0c2.1-1.4 3-1.1 3-1.1.6 1.5.2 2.6.1 2.9.7.8 1.1 1.8 1.1 3 0 4.3-2.6 5.2-5.1 5.5.4.3.8 1 .8 2v3c0 .3.2.7.8.6A11.1 11.1 0 0 0 12 .9Z" /></svg>
  );
}

export default function AuthPage() {
  const { data: session, isPending } = authClient.useSession();
  const [pending, setPending] = useState<Provider | null>(null);
  const [error, setError] = useState("");

  async function continueWith(provider: Provider) {
    setError("");
    setPending(provider);
    try {
      const result = await authClient.signIn.social({ provider, callbackURL: "/" });
      if (result.error) {
        setError(result.error.message ?? "We couldn't start sign-in. Please try again.");
        setPending(null);
      }
    } catch {
      setError("We couldn't start sign-in. Please try again.");
      setPending(null);
    }
  }

  return (
    <main className="login-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="SOR Study Assistant home"><BrandLogo /><span>SOR Study Assistant</span></Link>
        <div className="site-header-actions"><Link className="auth-back-link" href="/">Back to chat</Link><ThemeToggle /></div>
      </header>
      <section className="auth-card" aria-labelledby="auth-heading">
        <div className="card-kicker"><span className="status-dot" /> ACCOUNT ACCESS</div>
        {isPending ? <div className="session-loading" role="status" aria-label="Checking your session"><span className="loading-orb" /></div> : session?.user ? (
          <div className="signed-in-view"><p className="eyebrow">YOU’RE ALREADY SIGNED IN</p><h1 id="auth-heading">Welcome back.</h1><p className="card-description">Your SOR Study Assistant workspace is ready.</p><Link className="workspace-link" href="/">Go to your workspace <span aria-hidden="true">↗</span></Link></div>
        ) : <>
          <p className="eyebrow">YOUR KNOWLEDGE, IN CONVERSATION</p>
          <h1 id="auth-heading">Welcome to SOR Study Assistant.</h1>
          <p className="card-description">Create an account or log in to continue to your workspace.</p>
          <div className="provider-list">
            {(["google", "github"] as const).map((provider) => <button className="provider-button" key={provider} type="button" onClick={() => void continueWith(provider)} disabled={pending !== null}><ProviderIcon provider={provider} /><span>{pending === provider ? `Connecting to ${provider === "google" ? "Google" : "GitHub"}…` : `Continue with ${provider === "google" ? "Google" : "GitHub"}`}</span><span className="button-arrow" aria-hidden="true">↗</span></button>)}
          </div>
          <p className="privacy-note">Use the same secure flow to create an account or sign in.</p>
        </>}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </section>
      <footer className="site-footer"><span>SOR Study Assistant</span><span className="footer-status"><span className="status-dot" /> Secure sign-in</span></footer>
    </main>
  );
}
