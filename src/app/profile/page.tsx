"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/auth-client";
import { ThemeToggle } from "@/components/theme-provider";
import { BrandLogo } from "@/components/brand-logo";
import { setTourCachedComplete } from "@/lib/onboarding/chat-tour";

async function signOutAndRefresh() {
  await authClient.signOut();
  window.location.reload();
}

const CONFIRM_WORD = "DELETE";

function DeleteAccount() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [needsFreshSignIn, setNeedsFreshSignIn] = useState(false);

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmation !== CONFIRM_WORD) return;
    setDeleting(true);
    setError("");
    let deleteError: { code?: string } | null;
    try {
      ({ error: deleteError } = await authClient.deleteUser());
    } catch {
      // Network failure before the server answered.
      setDeleting(false);
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }
    if (!deleteError) {
      // Full reload, not client navigation, so no cached session survives the deletion.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/?account=deleted";
      return;
    }
    setDeleting(false);
    if (deleteError.code === "SESSION_EXPIRED") {
      setNeedsFreshSignIn(true);
      setError("For your security, sign in again before deleting your account. Then come back to this page.");
    } else {
      setError("Your account couldn't be deleted. Please try again.");
    }
  }

  function openDialog() {
    setConfirmation("");
    setError("");
    setNeedsFreshSignIn(false);
    dialogRef.current?.showModal();
  }

  function closeDialog() {
    if (!deleting) dialogRef.current?.close();
  }

  async function signInAgain() {
    await authClient.signOut();
    // Full reload so the sign-in page starts without the old session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/auth";
  }

  return <>
    <button className="profile-delete-account" type="button" onClick={openDialog}>Delete account</button>
    {/* Native modal dialog: traps focus, closes on Escape, and blocks the page behind it. */}
    <dialog
      ref={dialogRef}
      className="delete-dialog"
      aria-labelledby="delete-account-heading"
      onCancel={(event) => { if (deleting) event.preventDefault(); }}
      onMouseDown={(event) => { if (event.target === dialogRef.current) closeDialog(); }}
    >
      <div className="danger-zone">
        <h2 id="delete-account-heading">Delete your account?</h2>
        <p>This permanently deletes your account and everything in it:</p>
        <ul>
          <li>the PDFs you uploaded and their searchable passages</li>
          <li>all your conversations and chat attachments</li>
          <li>your sign-in connections</li>
        </ul>
        <p>Shared study materials stay available to other users. This can&apos;t be undone.</p>
        <form onSubmit={(event) => void deleteAccount(event)}>
          <label htmlFor="delete-confirmation">Type <strong>{CONFIRM_WORD}</strong> to confirm</label>
          <input id="delete-confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" spellCheck={false} disabled={deleting} autoFocus />
          <div className="delete-dialog-actions">
            <button className="profile-signout" type="button" onClick={closeDialog} disabled={deleting}>Cancel</button>
            <button className="danger-button" type="submit" disabled={confirmation !== CONFIRM_WORD || deleting}>{deleting ? "Deleting…" : "Delete my account"}</button>
          </div>
        </form>
        {error && <p className="danger-error" role="alert">{error}</p>}
        {needsFreshSignIn && <button className="profile-signout" type="button" onClick={() => void signInAgain()}>Sign out and sign in again</button>}
      </div>
    </dialog>
  </>;
}

/** Resets the guided tour and goes back to the chat page, where it starts again. */
function ReplayTour({ userId }: { userId: string }) {
  const router = useRouter();
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState("");

  async function replay() {
    setResetting(true);
    setError("");
    try {
      const response = await fetch("/api/onboarding/tour", { method: "DELETE" });
      if (!response.ok) throw new Error();
      setTourCachedComplete(userId, false);
      router.push("/");
    } catch {
      setResetting(false);
      setError("Couldn't restart the tour. Please try again.");
    }
  }

  return <>
    <button className="profile-signout" type="button" onClick={() => void replay()} disabled={resetting}>{resetting ? "Starting tour…" : "Replay the guided tour"}</button>
    {error && <p className="auth-error" role="alert">{error}</p>}
  </>;
}

export default function ProfilePage() {
  const { data: session, isPending } = authClient.useSession();
  const user = session?.user;

  return (
    <main className="login-shell">
      <header className="site-header">
        <Link className="brand" href="/" aria-label="SOR Study Assistant home"><BrandLogo /><span>SOR Study Assistant</span></Link>
        <div className="site-header-actions"><Link className="auth-back-link" href="/">Back to chat</Link><ThemeToggle /></div>
      </header>
      <section className="auth-card profile-card" aria-labelledby="profile-heading">
        <div className="card-kicker"><span className="status-dot" /> YOUR ACCOUNT</div>
        {isPending ? <div className="session-loading" role="status" aria-label="Loading profile"><span className="loading-orb" /></div> : user ? (
          <div className="profile-page-content">
            <div className="profile-avatar">
              {user.image ? <Image src={user.image} alt={`${user.name || "Your"} profile`} width={88} height={88} unoptimized /> : <span>{user.name?.trim().charAt(0).toUpperCase() || "U"}</span>}
            </div>
            <p className="eyebrow">PROFILE</p>
            <h1 id="profile-heading">{user.name || "Your profile"}</h1>
            <p className="card-description">Your SOR Study Assistant account details.</p>
            <div className="profile-details"><span className="profile-label">EMAIL ADDRESS</span><span className="profile-email">{user.email}</span></div>
            <ReplayTour userId={user.id} />
            <button className="profile-signout" type="button" onClick={() => void signOutAndRefresh()}>Sign out</button>
            <DeleteAccount />
          </div>
        ) : (
          <div className="profile-page-content"><p className="eyebrow">ACCOUNT</p><h1 id="profile-heading">Sign in to view your profile.</h1><p className="card-description">Your profile details will appear here after you sign in.</p><Link className="workspace-link" href="/auth">Log in or sign up <span aria-hidden="true">↗</span></Link></div>
        )}
      </section>
      <footer className="site-footer"><span>SOR Study Assistant</span><span className="footer-status"><span className="status-dot" /> Secure account</span></footer>
    </main>
  );
}
