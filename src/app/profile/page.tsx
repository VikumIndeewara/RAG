"use client";

import Image from "next/image";
import Link from "next/link";
import { authClient } from "@/lib/auth/auth-client";
import { ThemeToggle } from "@/components/theme-provider";
import { BrandLogo } from "@/components/brand-logo";

async function signOutAndRefresh() {
  await authClient.signOut();
  window.location.reload();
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
            <button className="profile-signout" type="button" onClick={() => void signOutAndRefresh()}>Sign out</button>
          </div>
        ) : (
          <div className="profile-page-content"><p className="eyebrow">ACCOUNT</p><h1 id="profile-heading">Sign in to view your profile.</h1><p className="card-description">Your profile details will appear here after you sign in.</p><Link className="workspace-link" href="/auth">Log in or sign up <span aria-hidden="true">↗</span></Link></div>
        )}
      </section>
      <footer className="site-footer"><span>SOR Study Assistant</span><span className="footer-status"><span className="status-dot" /> Secure account</span></footer>
    </main>
  );
}
