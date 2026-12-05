"use client";

import Image from "next/image";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";

const markdownPlugins = [remarkGfm, remarkMath];
const markdownRenderPlugins = [rehypeKatex];
const markdownCodePattern = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`+[^`\n]*?`+)/g;

function normalizeMathDelimiters(text: string) {
  return text.split(markdownCodePattern).map((part, index) => {
    if (index % 2 === 1) return part;
    return part
      .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expression: string) => `$$${expression}$$`)
      .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expression: string) => `$${expression}$`);
  }).join("");
}

function linkCitations(text: string, validCitationIds: Set<string>) {
  return text.split(markdownCodePattern).map((part, index) => {
    if (index % 2 === 1) return part;
    return part.replace(/\[(S\d+)\]/g, (marker, citationId: string) =>
      validCitationIds.has(citationId) ? `[${marker}](#source-${citationId})` : marker,
    );
  }).join("");
}

function MarkdownContent({ text, className, citationIds = [] }: { text: string; className: string; citationIds?: string[] }) {
  const validCitationIds = new Set(citationIds);
  const markdown = linkCitations(normalizeMathDelimiters(text), validCitationIds);

  function handleCitationClick(event: MouseEvent<HTMLDivElement>) {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#source-"]');
    if (!link) return;
    const source = document.getElementById(link.hash.slice(1));
    if (!source) return;

    event.preventDefault();
    const disclosure = source.closest("details");
    if (disclosure) disclosure.open = true;
    window.history.replaceState(null, "", link.hash);
    requestAnimationFrame(() => source.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  return <div className={`markdown-content ${className}`} onClick={handleCitationClick}>
    <ReactMarkdown remarkPlugins={markdownPlugins} rehypePlugins={markdownRenderPlugins}>
      {markdown}
    </ReactMarkdown>
  </div>;
}

type IconName = "menu" | "plus" | "settings" | "search" | "paperclip" | "arrow" | "spark" | "chevron" | "close" | "book" | "message";

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1a1.7 1.7 0 0 1-2.4 2.4l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a1.7 1.7 0 0 1-3.4 0v-.2a1.7 1.7 0 0 0-2.9-1.2l-.1.1a1.7 1.7 0 1 1-2.4-2.4l.1-.1A1.7 1.7 0 0 0 4.2 12v-.2a1.7 1.7 0 0 1 0-3.4h.2a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a1.7 1.7 0 1 1 2.4-2.4l.1.1a1.7 1.7 0 0 0 2.9-1.2v-.2a1.7 1.7 0 0 1 3.4 0v.2a1.7 1.7 0 0 0 2.9 1.2l.1-.1a1.7 1.7 0 0 1 2.4 2.4l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.2a1.7 1.7 0 0 1 0 3.4h-.2a1.7 1.7 0 0 0-1.2 2.9Z" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
    paperclip: <path d="m8 12.5 6.8-6.8a3.5 3.5 0 0 1 5 5l-8.5 8.5a5 5 0 0 1-7.1-7.1l8.2-8.2" />,
    arrow: <><path d="M12 19V5M6 11l6-6 6 6" /></>,
    spark: <><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" /><path d="m19 14 .9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14Z" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z" /><path d="M4 5.5v16M8 7h8M8 11h7" /></>,
    message: <><path d="M21 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 21 11.5Z" /></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

type SearchResult = {
  id: string;
  text: string;
  semanticScore: number;
  relevanceScore: number;
  source: {
    documentId: string;
    title: string;
    filename: string;
    chunkIndex: number | null;
    pageStart: number | null;
    pageEnd: number | null;
    headingPath: string[];
  };
};
type Citation = SearchResult["source"] & { citationId: string };
type AvailableModel = { id: string; name: string };
type ChatMessage = { id: number; role: "user" | "assistant"; text: string; results?: SearchResult[]; citations?: Citation[]; model?: string };

export default function Home() {
  const { data: session, isPending } = authClient.useSession();
  const [collapsed, setCollapsed] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [attached, setAttached] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [modelError, setModelError] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const user = session?.user;

  useEffect(() => {
    const savedModel = window.localStorage.getItem("ragapp:ai-model");
    if (savedModel) setSelectedModel(savedModel);
  }, []);

  async function openSettings() {
    setSettingsOpen(true);
    if (availableModels.length || loadingModels) return;
    setLoadingModels(true);
    setModelError("");
    try {
      const response = await fetch("/api/chat/models", { cache: "no-store" });
      const payload = await response.json() as { models?: AvailableModel[]; defaultModel?: string | null; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Could not load AI models.");
      const models = payload.models ?? [];
      setAvailableModels(models);
      const saved = window.localStorage.getItem("ragapp:ai-model");
      const nextModel = saved && models.some((model) => model.id === saved) ? saved : payload.defaultModel ?? models[0]?.id ?? "";
      setSelectedModel(nextModel);
      if (nextModel) window.localStorage.setItem("ragapp:ai-model", nextModel);
    } catch (error) {
      setModelError(error instanceof Error ? error.message : "Could not load AI models.");
    } finally {
      setLoadingModels(false);
    }
  }

  function changeModel(model: string) {
    setSelectedModel(model);
    window.localStorage.setItem("ragapp:ai-model", model);
  }

  function startNewChat() {
    setMessages([]);
    setPrompt("");
    setAttached([]);
    setNotice("");
    inputRef.current?.focus();
  }

  async function submitPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = prompt.trim();
    if (!text) {
      setNotice("Enter a question to search your resources.");
      return;
    }
    const attachmentText = attached.length ? `\n\nAttached: ${attached.join(", ")}` : "";
    const messageId = Date.now();
    setMessages((previous) => [...previous, { id: messageId, role: "user", text: `${text}${attachmentText}` }]);
    setPrompt("");
    setAttached([]);
    setNotice("");
    setIsSearching(true);
    try {
      const response = await fetch("/api/chat/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: text, model: selectedModel || undefined }),
      });
      const payload = await response.json() as { results?: SearchResult[]; answer?: string; citations?: Citation[]; model?: string; error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Resource search failed.");
      const results = payload.results ?? [];
      setMessages((previous) => [...previous, {
        id: messageId + 1,
        role: "assistant",
        text: payload.answer ?? (results.length ? "I couldn't generate an answer from the retrieved notes." : "No relevant material found in your resources."),
        results,
        citations: payload.citations ?? [],
        model: payload.model,
      }]);
    } catch (error) {
      setMessages((previous) => [...previous, {
        id: messageId + 1,
        role: "assistant",
        text: error instanceof Error ? error.message : "Resource search is temporarily unavailable.",
      }]);
    } finally {
      setIsSearching(false);
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setAttached((previous) => [...previous, ...Array.from(files).map((file) => file.name)]);
  }

  return (
    <main className={`chat-app${collapsed ? " sidebar-collapsed" : ""}`}>
      <aside className="chat-sidebar" aria-label="Main navigation">
        <div className="sidebar-top">
          <div className="sidebar-brand-row">
            <Link className="chat-brand" href="/" aria-label="RagApp home"><span className="brand-mark">r</span><span className="brand-word">ragapp</span></Link>
            <button className="icon-button sidebar-toggle" type="button" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}><Icon name="menu" /></button>
          </div>
          <button className="new-chat-button" type="button" onClick={startNewChat} title="New chat"><Icon name="plus" /><span>New chat</span><kbd>⌘ K</kbd></button>
          <div className="sidebar-label">YOUR SPACE</div>
          <button className="nav-item current" type="button" onClick={startNewChat}><Icon name="message" /><span>New conversation</span></button>
          <div className="sidebar-label recent-label">RECENT</div>
          <div className="empty-history"><span className="history-line" /><span>Your conversations<br />will show up here</span></div>
        </div>
        <div className="sidebar-bottom">
          <Link className="nav-item" href="/upload" title="Search resources"><Icon name="book" /><span>My resources</span></Link>
          <button className="nav-item" type="button" onClick={() => void openSettings()} title="Settings"><Icon name="settings" /><span>Settings</span></button>
          <div className="sidebar-footer"><span className="footer-avatar">{user?.name?.trim().charAt(0).toUpperCase() || "R"}</span><span className="footer-brand">RagApp workspace</span><span className="footer-plan">FREE</span></div>
        </div>
      </aside>

      <section className="chat-main">
        <header className="chat-header">
          <div className="header-left">
            {collapsed && <button className="icon-button header-menu" type="button" onClick={() => setCollapsed(false)} aria-label="Expand sidebar"><Icon name="menu" /></button>}
            <div className="breadcrumb"><span>Workspace</span><Icon name="chevron" size={14} /><strong>New chat</strong></div>
          </div>
          <div className="header-actions">
            <Link className="resource-search" href="/upload"><Icon name="search" size={16} /><span>Search resources</span><kbd>⌘ K</kbd></Link>
            <span className="header-divider" />
            {isPending ? <span className="profile-loading" /> : user ? (
              <div className="account-pill">
                <span className="account-avatar">{user.image ? <Image src={user.image} alt="" width={30} height={30} unoptimized /> : user.name?.trim().charAt(0).toUpperCase() || "U"}</span>
                <span className="account-name">{user.name || "Your account"}</span>
                <div className="account-menu-wrap">
                  <button className="account-more" type="button" aria-label="Open account menu" aria-haspopup="menu" aria-expanded={accountMenuOpen} title="Account menu" onClick={() => setAccountMenuOpen((open) => !open)}><Icon name="chevron" size={15} /></button>
                  {accountMenuOpen && <div className="account-menu" role="menu">
                    <div className="account-menu-user"><span>{user.name || "Your account"}</span><small>{user.email}</small></div>
                    <Link href="/profile" className="account-menu-item" role="menuitem" onClick={() => setAccountMenuOpen(false)}><span className="menu-profile-icon">{user.name?.trim().charAt(0).toUpperCase() || "U"}</span>Go to profile</Link>
                    <button className="account-menu-item signout-item" role="menuitem" type="button" onClick={() => void authClient.signOut()}><Icon name="arrow" size={15} />Sign out</button>
                  </div>}
                </div>
              </div>
            ) : <div className="auth-actions"><Link href="/auth" className="login-link">Log in</Link><Link href="/auth" className="signup-button">Sign up <Icon name="arrow" size={14} /></Link></div>}
          </div>
        </header>

        <div className={`chat-content${messages.length ? " has-messages" : ""}`}>
          {messages.length === 0 ? (
            <div className="welcome-block">
              <div className="welcome-spark"><Icon name="spark" size={19} /></div>
              <p className="welcome-eyebrow">YOUR KNOWLEDGE, IN CONVERSATION</p>
              <h1>What would you like<br className="desktop-break" /> to <span>discover?</span></h1>
              <p className="welcome-subtitle">Ask a question or explore the resources in your workspace.</p>
              <div className="suggestion-row" aria-label="Suggested prompts">
                <button type="button" onClick={() => setPrompt("Summarize my resources")}>Summarize my resources <Icon name="arrow" size={14} /></button>
                <button type="button" onClick={() => setPrompt("Find key insights")}>Find key insights <Icon name="arrow" size={14} /></button>
              </div>
            </div>
          ) : (
            <div className="message-list" aria-live="polite">{messages.map((message) => message.role === "user" ? (
              <article className="chat-message user-message" key={message.id}><div className="message-avatar">{user?.name?.trim().charAt(0).toUpperCase() || "Y"}</div><div><div className="message-author">You</div><p>{message.text}</p></div></article>
            ) : (
              <article className="chat-message assistant-message" key={message.id}>
                <div className="assistant-avatar"><Icon name="spark" size={15} /></div>
                <div className="assistant-message-body">
                  <div className="message-author">RagApp · {message.model || "Answer"}</div>
                  <MarkdownContent text={message.text} className="assistant-markdown" citationIds={message.citations?.map(({ citationId }) => citationId)} />
                  {!!message.results?.length && <details className="sources-disclosure">
                    <summary><span>Sources</span><span className="source-count">{message.results.length} {message.results.length === 1 ? "passage" : "passages"}</span><Icon name="chevron" size={15} /></summary>
                    <div className="source-list">{message.results.map((result, index) => {
                      const citationId = message.citations?.[index]?.citationId ?? `S${index + 1}`;
                      return <section className="retrieved-result" id={`source-${citationId}`} key={result.id}>
                        <div className="retrieved-source">
                          <span className="citation-tag">[{citationId}]</span>
                          <span className="source-icon"><Icon name="book" size={14} /></span>
                          <div className="source-metadata">
                            <strong>{result.source.title}</strong>
                            <span>{result.source.filename}{result.source.pageStart ? ` · p. ${result.source.pageStart}${result.source.pageEnd && result.source.pageEnd !== result.source.pageStart ? `–${result.source.pageEnd}` : ""}` : result.source.chunkIndex !== null ? ` · chunk ${result.source.chunkIndex + 1}` : ""}</span>
                          </div>
                          <span className="match-score">{Math.round(result.semanticScore * 100)}% match</span>
                        </div>
                        {result.source.headingPath.length > 0 && <div className="result-heading-path">{result.source.headingPath.join(" / ")}</div>}
                        <MarkdownContent text={result.text} className="result-excerpt source-markdown" />
                      </section>;
                    })}</div>
                  </details>}
                </div>
              </article>
            ))}{isSearching && <div className="searching-indicator" role="status"><span className="loading-orb" /> Finding relevant notes and drafting an answer…</div>}</div>
          )}

          <div className="composer-wrap">
            {notice && <div className="chat-notice" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Dismiss"><Icon name="close" size={14} /></button></div>}
            <form className="composer" onSubmit={submitPrompt}>
              {attached.length > 0 && <div className="attachment-list">{attached.map((file, index) => <span className="attachment-chip" key={`${file}-${index}`}>{file}<button type="button" aria-label={`Remove ${file}`} onClick={() => setAttached((items) => items.filter((_, i) => i !== index))}><Icon name="close" size={12} /></button></span>)}</div>}
              <textarea ref={inputRef} value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} rows={2} aria-label="Message RagApp" placeholder="Ask anything about your resources..." />
              <div className="composer-toolbar"><div className="composer-tools"><input ref={fileRef} className="visually-hidden" type="file" multiple onChange={(event) => handleFiles(event.target.files)} /><button className="composer-icon" type="button" aria-label="Add files" title="Add files" onClick={() => fileRef.current?.click()}><Icon name="plus" size={19} /></button><span className="tool-separator" /><button className="search-mode" type="button" onClick={() => setNotice("Search is scoped to your workspace resources.")}><Icon name="search" size={15} /><span>Search</span></button></div><div className="composer-submit-group"><span className="composer-hint">Enter to send</span><button className="send-button" type="submit" aria-label="Send message" disabled={isSearching || !prompt.trim()}><Icon name="arrow" size={18} /></button></div></div>
            </form>
            <p className="composer-caption">RagApp can make mistakes. Check important information against your sources.</p>
          </div>
        </div>
      </section>
      {settingsOpen && <div className="settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
        <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <div className="settings-heading"><div><p className="settings-kicker">WORKSPACE PREFERENCES</p><h2 id="settings-title">AI model</h2></div><button className="settings-close" type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings"><Icon name="close" size={17} /></button></div>
          <p className="settings-description">Choose which configured model writes answers from your lecture notes.</p>
          {loadingModels ? <div className="models-loading" role="status"><span className="loading-orb" /> Loading available models…</div> : modelError ? <div className="model-error" role="alert">{modelError}<button type="button" onClick={() => { setAvailableModels([]); void openSettings(); }}>Try again</button></div> : availableModels.length ? <label className="model-select-label" htmlFor="ai-model-select">Answer model<select id="ai-model-select" value={selectedModel} onChange={(event) => changeModel(event.target.value)}>{availableModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}</select><span>Applies to new messages. Your selection is saved in this browser.</span></label> : <p className="settings-description">No models are configured.</p>}
          <div className="settings-footer"><span>Model credentials stay on the server.</span><button type="button" onClick={() => setSettingsOpen(false)}>Done</button></div>
        </section>
      </div>}
    </main>
  );
}
