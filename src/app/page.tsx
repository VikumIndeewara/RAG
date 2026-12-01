"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

type Provider = "google" | "github";

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="h-5 w-5">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.8 6.1C12.3 13.4 17.6 9.5 24 9.5Z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.2-.4-4.7H24v9h12.4c-.6 2.9-2.3 5.4-4.8 7.1l7.7 6c4.5-4.2 6.8-10.2 6.8-17.4Z" />
      <path fill="#FBBC05" d="M10.4 28.7a14.5 14.5 0 0 1 0-9.4l-7.8-6.1a24 24 0 0 0 0 21.6l7.8-6.1Z" />
      <path fill="#34A853" d="M24 48c6.5 0 12-2.1 16-6.1l-7.7-6c-2.1 1.4-4.8 2.3-8.3 2.3-6.4 0-11.7-3.9-13.6-9.3l-7.8 6.1C6.5 42.6 14.6 48 24 48Z" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 fill-current">
      <path d="M12 .9a11.1 11.1 0 0 0-3.5 21.6c.6.1.8-.3.8-.6v-2.1c-3.1.7-3.8-1.3-3.8-1.3-.5-1.3-1.2-1.6-1.2-1.6-1-.7.1-.7.1-.7 1.1.1 1.7 1.1 1.7 1.1 1 .1.7 2.5 3.3 1.8.1-.7.4-1.2.7-1.5-2.5-.3-5.1-1.2-5.1-5.5 0-1.2.4-2.2 1.1-3-.1-.3-.5-1.4.1-2.9 0 0 .9-.3 3 1.1a10.4 10.4 0 0 1 5.5 0c2.1-1.4 3-1.1 3-1.1.6 1.5.2 2.6.1 2.9.7.8 1.1 1.8 1.1 3 0 4.3-2.6 5.2-5.1 5.5.4.3.8 1 .8 2v3c0 .3.2.7.8.6A11.1 11.1 0 0 0 12 .9Z" />
    </svg>
  );
}

export default function Home() {
  const { data: session, isPending } = authClient.useSession();
  const [pendingProvider, setPendingProvider] = useState<Provider | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function signIn(provider: Provider) {
    setError("");
    setPendingProvider(provider);
    try {
      const result = await authClient.signIn.social({ provider, callbackURL: "/" });
      if (result.error) {
        setError(result.error.message ?? "We couldn't start sign-in. Please try again.");
        setPendingProvider(null);
      }
    } catch {
      setError("We couldn't start sign-in. Please try again.");
      setPendingProvider(null);
    }
  }

  async function signOut() {
    setError("");
    setIsSigningOut(true);
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setError(result.error.message ?? "We couldn't sign you out. Please try again.");
        setIsSigningOut(false);
      }
    } catch {
      setError("We couldn't sign you out. Please try again.");
      setIsSigningOut(false);
    }
  }

  const user = session?.user;

  return (
    <main className="login-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="RagApp home">
          <span className="brand-mark" aria-hidden="true">r</span>
          <span>ragapp</span>
        </Link>
        <span className="header-note">Your workspace, together.</span>
      </header>

      <section className="auth-card" aria-labelledby="welcome-heading">
        <div className="card-kicker"><span className="status-dot" /> ACCOUNT ACCESS</div>

        {isPending ? (
          <div className="session-loading" role="status" aria-label="Checking your session">
            <span className="loading-orb" />
          </div>
        ) : user ? (
          <div className="signed-in-view">
            <div className="profile-avatar">
              {user.image ? (
                <Image src={user.image} alt={`${user.name}'s profile`} width={88} height={88} unoptimized />
              ) : (
                <span>{user.name?.trim().charAt(0).toUpperCase() || "U"}</span>
              )}
            </div>
            <p className="eyebrow">YOU’RE SIGNED IN</p>
            <h1 id="welcome-heading">Welcome, {user.name || "there"}.</h1>
            <p className="card-description">You’re all set. Your account is ready to use.</p>
            <div className="profile-details">
              <span className="profile-label">SIGNED IN AS</span>
              <span className="profile-email">{user.email}</span>
            </div>
            <Link className="workspace-link" href="/upload">Upload a document <span aria-hidden="true">↗</span></Link>
            <button className="sign-out-button" type="button" onClick={signOut} disabled={isSigningOut}>
              {isSigningOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        ) : (
          <>
            <p className="eyebrow">A GOOD PLACE TO BEGIN</p>
            <h1 id="welcome-heading">Welcome back.</h1>
            <p className="card-description">Sign in to continue to your RagApp workspace.</p>

            <div className="provider-list">
              <button
                className="provider-button"
                type="button"
                onClick={() => signIn("google")}
                disabled={pendingProvider !== null}
              >
                <GoogleMark />
                <span>{pendingProvider === "google" ? "Connecting to Google…" : "Continue with Google"}</span>
                <span className="button-arrow" aria-hidden="true">↗</span>
              </button>
              <button
                className="provider-button"
                type="button"
                onClick={() => signIn("github")}
                disabled={pendingProvider !== null}
              >
                <GitHubMark />
                <span>{pendingProvider === "github" ? "Connecting to GitHub…" : "Continue with GitHub"}</span>
                <span className="button-arrow" aria-hidden="true">↗</span>
              </button>
            </div>

            <p className="privacy-note">Your account details stay private and secure.</p>
          </>
        )}

        {error && <p className="auth-error" role="alert">{error}</p>}
      </section>

      <footer className="site-footer">
        <span>RagApp</span>
        <span className="footer-status"><span className="status-dot" /> Secure sign-in</span>
      </footer>
    </main>
  );
}
