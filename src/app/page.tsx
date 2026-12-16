"use client";

import "./chat.css";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { authClient } from "@/lib/auth/auth-client";
import { MarkdownContent } from "@/components/markdown-content";
import { SourceLink, SourcePreviewPanel, openPdfInNewTabOnTouch, type PreviewSource } from "@/components/source-preview-panel";
import { ExtractionNote } from "@/components/extraction-badge";
import { EXTRACTION_METHOD_INFO, isExtractionSummary, type ExtractionMethod, type ExtractionSummary } from "@/lib/processor/extraction-methods";
import { ThemeToggle, useTheme } from "@/components/theme-provider";
import { BrandLogo } from "@/components/brand-logo";
import { GuidedTour } from "@/components/guided-tour";
import { CHAT_TOUR_STEPS, isTourCachedComplete, setTourCachedComplete } from "@/lib/onboarding/chat-tour";

type IconName = "menu" | "plus" | "settings" | "search" | "paperclip" | "arrow" | "spark" | "chevron" | "close" | "book" | "document" | "message" | "sun" | "moon";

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
    document: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
    message: <><path d="M21 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 21 11.5Z" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>,
    moon: <path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z" />,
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
    sourceUrl: string | null;
    hasSourceFile: boolean;
    chunkIndex: number | null;
    pageStart: number | null;
    pageEnd: number | null;
    headingPath: string[];
    extractionMethod?: ExtractionMethod | null;
  };
};
type Citation = SearchResult["source"] & { citationId: string };
type AvailableModel = { id: string; name: string };
type ChatAttachment = { id: string; conversationId: string | null; filename: string; mimeType: string; kind: "pdf" | "image"; chunkCount?: number; extractionMethod?: ExtractionMethod; file?: File };
type ChatMessage = { id: string | number; role: "user" | "assistant"; text: string; results?: SearchResult[]; citations?: Citation[]; extraction?: ExtractionSummary; model?: string };
type ConversationSummary = { id: string; topic: string; updatedAt: string };
type DeleteConfirmation = { type: "conversation"; conversation: ConversationSummary } | { type: "all" };

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.text();
  try {
    return JSON.parse(body) as T;
  } catch {
    const message = body.trim() && !body.trim().startsWith("<")
      ? body.slice(0, 240)
      : `The server returned an empty or invalid response (HTTP ${response.status}).`;
    throw new Error(message);
  }
}

async function signOutAndRefresh() {
  await authClient.signOut();
  window.location.reload();
}

export default function Home() {
  const { data: session, isPending } = authClient.useSession();
  const { theme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);
  const [deletingAllConversations, setDeletingAllConversations] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState<DeleteConfirmation | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeTopic, setActiveTopic] = useState("");
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [attached, setAttached] = useState<ChatAttachment[]>([]);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
  const [uploadingAttachmentName, setUploadingAttachmentName] = useState("");
  const [notice, setNotice] = useState("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [modelError, setModelError] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [previewSource, setPreviewSource] = useState<PreviewSource | null>(null);
  // Phones and small tablets: the sidebar is a slide-over drawer instead of a column.
  const [drawerOpen, setDrawerOpen] = useState(false);
  // False when the user has scrolled up to read; then new messages don't yank the view.
  const [atBottom, setAtBottom] = useState(true);
  // Matches the CSS breakpoint where the sidebar becomes a drawer and the source preview a full-screen sheet.
  const [isMobileLayout, setIsMobileLayout] = useState(false);
  // First-visit guided tour, shown once per account.
  const [tourOpen, setTourOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerWasOpen = useRef(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const wasLoadingConversation = useRef(false);
  const focusBeforeModal = useRef<HTMLElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const chatViewVersion = useRef(0);
  const historyRequestVersion = useRef(0);
  const user = session?.user;
  const userId = user?.id;

  const refreshConversations = useCallback(async () => {
    if (!userId) return;
    const requestVersion = ++historyRequestVersion.current;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const response = await fetch("/api/chat/conversations", { cache: "no-store" });
      const payload = await readJson<{ conversations?: ConversationSummary[]; error?: string }>(response);
      if (!response.ok) throw new Error(payload.error ?? "Could not load conversations.");
      if (historyRequestVersion.current === requestVersion) setConversations(payload.conversations ?? []);
    } catch (error) {
      if (historyRequestVersion.current === requestVersion) setHistoryError(error instanceof Error ? error.message : "Could not load conversations.");
    } finally {
      if (historyRequestVersion.current === requestVersion) setHistoryLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      historyRequestVersion.current += 1;
      setConversations([]);
      setHistoryError("");
      setHistoryLoading(false);
      return;
    }
    if (isPending) return;
    void refreshConversations();
    const refreshOnFocus = () => { void refreshConversations(); };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [userId, isPending, refreshConversations]);

  // Show the guided tour to signed-in users who haven't finished or skipped it.
  useEffect(() => {
    if (!userId || isPending || isTourCachedComplete(userId)) return;
    let cancelled = false;
    fetch("/api/onboarding/tour", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<{ completed?: boolean }> : null)
      .then((body) => {
        if (cancelled || !body) return;
        if (body.completed) setTourCachedComplete(userId, true);
        else setTourOpen(true);
      })
      .catch(() => { /* no tour if the status can't be checked */ });
    return () => { cancelled = true; };
  }, [userId, isPending]);

  function closeTour() {
    setTourOpen(false);
    if (!userId) return;
    // Finishing and skipping both count as done.
    setTourCachedComplete(userId, true);
    void fetch("/api/onboarding/tour", { method: "POST" }).catch(() => { /* cached locally; the server is asked again next device */ });
  }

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
      const payload = await readJson<{ models?: AvailableModel[]; defaultModel?: string | null; error?: string }>(response);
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

  const scrollToLatest = useCallback((behavior: ScrollBehavior = "smooth") => {
    const list = messageListRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior });
  }, []);

  function handleMessageScroll() {
    const list = messageListRef.current;
    if (list) setAtBottom(list.scrollHeight - list.scrollTop - list.clientHeight < 80);
  }

  // Follow new messages and the "searching" indicator, unless the user scrolled up to read.
  useEffect(() => {
    if (atBottom) scrollToLatest();
  }, [messages.length, isSearching, atBottom, scrollToLatest]);

  // Grow the composer with its text, like ChatGPT and Claude (capped by CSS max-height).
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }, [prompt]);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 768px)");
    const update = () => {
      setIsMobileLayout(query.matches);
      if (!query.matches) setDrawerOpen(false);
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // When an opened conversation finishes loading, show its newest message (the list remounts,
  // so the message-count effect may not fire). Only on load completion, so scrolling up while
  // a new chat's first answer is pending isn't overridden.
  useEffect(() => {
    if (wasLoadingConversation.current && !loadingConversation) {
      setAtBottom(true);
      scrollToLatest("auto");
    }
    wasLoadingConversation.current = loadingConversation;
  }, [loadingConversation, scrollToLatest]);

  const modalOpen = settingsOpen || deleteConfirmation !== null;

  // Drawer focus: move into the drawer when it opens; back to the menu button when it closes,
  // unless it closed to open a dialog (that dialog takes focus instead).
  useEffect(() => {
    if (drawerOpen) drawerCloseRef.current?.focus();
    else if (drawerWasOpen.current && !modalOpen) menuButtonRef.current?.focus();
    drawerWasOpen.current = drawerOpen;
  }, [drawerOpen, modalOpen]);

  // Settings and delete dialogs: focus the top-most dialog's first button; when all close,
  // return focus to where it was (or the menu button if that control is now hidden).
  useEffect(() => {
    if (modalOpen) {
      if (!focusBeforeModal.current) focusBeforeModal.current = document.activeElement as HTMLElement | null;
      const selector = deleteConfirmation ? ".delete-confirm-dialog button" : ".settings-dialog button";
      requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
    } else if (focusBeforeModal.current) {
      const previous = focusBeforeModal.current;
      focusBeforeModal.current = null;
      // Fall back when the opener is gone or hidden, e.g. a deleted conversation's button,
      // or the drawer's Settings button once the drawer closes. The menu button is only
      // visible on mobile (or with a collapsed sidebar), so try other always-present controls.
      const usable = (element: HTMLElement | null): element is HTMLElement => Boolean(element) && element!.isConnected &&
        !element!.closest("[inert]") &&
        (typeof element!.checkVisibility === "function" ? element!.checkVisibility({ checkVisibilityCSS: true }) : element!.offsetParent !== null);
      const fallback = [previous, menuButtonRef.current, document.querySelector<HTMLElement>(".new-chat-button"), inputRef.current].find(usable);
      fallback?.focus();
    }
  }, [modalOpen, deleteConfirmation]);

  // Account menu: close on a click outside it, or on Escape (returning focus to the trigger).
  useEffect(() => {
    if (!accountMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The menu owns this Escape: don't let it also close the source preview.
      event.stopPropagation();
      const focusWasInMenu = accountMenuRef.current?.contains(document.activeElement) ?? false;
      setAccountMenuOpen(false);
      if (focusWasInMenu) accountTriggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountMenuOpen]);

  // Escape closes the mobile drawer.
  useEffect(() => {
    if (!drawerOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setDrawerOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [drawerOpen]);

  const isDrawerLayout = () => window.matchMedia("(max-width: 768px)").matches;

  function openNavigation() {
    if (isDrawerLayout()) setDrawerOpen(true);
    else setCollapsed(false);
  }

  function startNewChat() {
    for (const attachment of attached) {
      if (!attachment.file && !attachment.conversationId) void fetch(`/api/chat/attachments?id=${encodeURIComponent(attachment.id)}`, { method: "DELETE" });
    }
    chatViewVersion.current += 1;
    setIsSearching(false);
    setLoadingConversation(false);
    setMessages([]);
    setActiveConversationId(null);
    setActiveTopic("");
    setPreviewSource(null);
    setPrompt("");
    setAttached([]);
    setNotice("");
    setDrawerOpen(false);
    setAtBottom(true);
    // On touch devices focusing would pop up the keyboard over the welcome screen.
    if (!window.matchMedia("(pointer: coarse)").matches) inputRef.current?.focus();
  }

  async function openConversation(conversation: ConversationSummary) {
    const requestViewVersion = ++chatViewVersion.current;
    setIsSearching(false);
    setLoadingConversation(true);
    setNotice("");
    setDrawerOpen(false);
    setAtBottom(true);
    try {
      const response = await fetch(`/api/chat/conversations/${encodeURIComponent(conversation.id)}`, { cache: "no-store" });
      const payload = await readJson<{ conversation?: { id: string; topic: string }; messages?: Array<{ id: string; role: string; text: string; model: string | null; metadata?: { results?: SearchResult[]; citations?: Citation[]; extraction?: unknown } | null }>; error?: string }>(response);
      if (!response.ok) throw new Error(payload.error ?? "Could not load this conversation.");
      if (chatViewVersion.current === requestViewVersion) {
        setActiveConversationId(payload.conversation!.id);
        setActiveTopic(payload.conversation!.topic);
        setMessages((payload.messages ?? []).filter((message) => message.role === "user" || message.role === "assistant").map((message) => ({
          id: message.id,
          role: message.role as "user" | "assistant",
          text: message.text,
          model: message.model ?? undefined,
          results: message.metadata?.results,
          citations: message.metadata?.citations,
          extraction: isExtractionSummary(message.metadata?.extraction) ? message.metadata.extraction : undefined,
        })));
        setPreviewSource(null);
      }
    } catch (error) {
      if (chatViewVersion.current === requestViewVersion) setNotice(error instanceof Error ? error.message : "Could not load this conversation.");
    } finally {
      if (chatViewVersion.current === requestViewVersion) setLoadingConversation(false);
    }
  }

  async function deleteConversation(conversation: ConversationSummary) {
    if (deletingConversationId) return;
    setDeletingConversationId(conversation.id);
    setNotice("");
    try {
      const response = await fetch(`/api/chat/conversations/${encodeURIComponent(conversation.id)}`, { method: "DELETE" });
      const payload = await readJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(payload.error ?? "Could not delete this conversation.");
      setConversations((previous) => previous.filter(({ id }) => id !== conversation.id));
      setDeleteConfirmation(null);
      if (activeConversationId === conversation.id) startNewChat();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not delete this conversation.");
    } finally {
      setDeletingConversationId(null);
    }
  }

  async function deleteAllConversations() {
    if (deletingAllConversations || deletingConversationId) return;
    setDeletingAllConversations(true);
    setNotice("");
    try {
      const response = await fetch("/api/chat/conversations", { method: "DELETE" });
      const payload = await readJson<{ error?: string; deletedCount?: number }>(response);
      if (!response.ok) throw new Error(payload.error ?? "Could not delete conversations.");
      setConversations([]);
      setDeleteConfirmation(null);
      setSettingsOpen(false);
      if (activeConversationId) startNewChat();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not delete conversations.");
      setDeleteConfirmation(null);
    } finally {
      setDeletingAllConversations(false);
    }
  }

  async function submitPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = prompt.trim();
    if (!text) {
      setNotice("Enter a question to search your resources.");
      return;
    }
    // Sending always brings the conversation back to the newest message.
    setAtBottom(true);
    const selectedAttachments = attached;
    let preparedAttachments = selectedAttachments;
    const attachmentText = selectedAttachments.length ? `\n\nAttached: ${selectedAttachments.map(({ filename }) => filename).join(", ")}` : "";
    const requestViewVersion = chatViewVersion.current;
    const messageId = Date.now();
    setMessages((previous) => [...previous, { id: messageId, role: "user", text: `${text}${attachmentText}` }]);
    setPrompt("");
    setNotice("");
    setIsSearching(true);
    try {
      if (selectedAttachments.some((attachment) => attachment.file)) {
        setUploadingAttachments(true);
        for (const attachment of selectedAttachments) {
          if (!attachment.file) continue;
          setUploadingAttachmentName(attachment.filename);
          const body = new FormData();
          body.append("file", attachment.file);
          if (activeConversationId) body.append("conversationId", activeConversationId);
          const uploadResponse = await fetch("/api/chat/attachments", { method: "POST", body });
          const uploadPayload = await readJson<{ attachment?: ChatAttachment; error?: string }>(uploadResponse);
          if (!uploadResponse.ok || !uploadPayload.attachment) {
            throw new Error(uploadPayload.error ?? `Could not process ${attachment.filename}.`);
          }
          preparedAttachments = preparedAttachments.map((item) => item.id === attachment.id ? uploadPayload.attachment! : item);
          setAttached(preparedAttachments);
        }
        setUploadingAttachments(false);
        setUploadingAttachmentName("");
      }
      const response = await fetch("/api/chat/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: text, model: selectedModel || undefined, conversationId: activeConversationId || undefined, attachmentIds: preparedAttachments.map(({ id }) => id) }),
      });
      const payload = await readJson<{ results?: SearchResult[]; answer?: string; citations?: Citation[]; extraction?: unknown; model?: string; conversationId?: string; error?: string }>(response);
      if (payload.conversationId) {
        preparedAttachments = preparedAttachments.map((attachment) => ({ ...attachment, conversationId: attachment.conversationId ?? payload.conversationId! }));
        setAttached(preparedAttachments);
        if (chatViewVersion.current === requestViewVersion) {
          setActiveConversationId(payload.conversationId);
          setActiveTopic((topic) => topic || text.slice(0, 120));
        }
        void refreshConversations();
      }
      if (!response.ok) throw new Error(payload.error ?? "Resource search failed.");
      const results = payload.results ?? [];
      if (chatViewVersion.current === requestViewVersion) setMessages((previous) => [...previous, {
          id: messageId + 1,
          role: "assistant",
          text: payload.answer ?? (results.length ? "I couldn't generate an answer from the retrieved notes." : "No relevant material found in your resources."),
          results,
          citations: payload.citations ?? [],
          extraction: isExtractionSummary(payload.extraction) ? payload.extraction : undefined,
          model: payload.model,
        }]);
      if (chatViewVersion.current === requestViewVersion) setAttached([]);
    } catch (error) {
      if (chatViewVersion.current === requestViewVersion) {
        setAttached(preparedAttachments);
        setPrompt(text);
      }
      if (chatViewVersion.current === requestViewVersion) setMessages((previous) => [...previous, {
          id: messageId + 1,
          role: "assistant",
          text: error instanceof Error ? error.message : "Resource search is temporarily unavailable.",
        }]);
    } finally {
      setUploadingAttachments(false);
      setUploadingAttachmentName("");
      if (chatViewVersion.current === requestViewVersion) setIsSearching(false);
    }
  }

  function handleFiles(files: FileList | null) {
    const selectedFiles = files ? Array.from(files) : [];
    if (!selectedFiles.length) return;
    if (attached.length + selectedFiles.length > 5) {
      setNotice("Attach up to five PDFs to a conversation.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setNotice("");
    const validFiles = selectedFiles.filter((file) => {
      const extension = file.name.toLowerCase().slice(file.name.lastIndexOf("."));
      const validPdf = extension === ".pdf" && file.type === "application/pdf";
      const validImage = (file.type === "image/jpeg" && [".jpg", ".jpeg"].includes(extension)) ||
        (file.type === "image/png" && extension === ".png") ||
        (file.type === "image/webp" && extension === ".webp") ||
        (file.type === "image/gif" && extension === ".gif");
      if (!validPdf && !validImage) {
        setNotice(`${file.name} is not a supported PDF or image.`);
        return false;
      }
      if (file.size >= 5 * 1024 * 1024) {
        setNotice(`${file.name} must be smaller than 5 MB.`);
        return false;
      }
      return true;
    });
    if (validFiles.length) {
      setAttached((previous) => [...previous, ...validFiles.map((file) => ({
        id: `pending:${crypto.randomUUID()}`,
        conversationId: activeConversationId,
        filename: file.name,
        mimeType: file.type,
        kind: file.type === "application/pdf" ? "pdf" as const : "image" as const,
        file,
      }))]);
      if (validFiles.length === selectedFiles.length) {
        setNotice(`${validFiles.length} attachment${validFiles.length === 1 ? " is" : "s are"} ready to send.`);
      }
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  function removeAttachment(attachment: ChatAttachment) {
    setAttached((previous) => previous.filter(({ id }) => id !== attachment.id));
    if (!attachment.file) void fetch(`/api/chat/attachments?id=${encodeURIComponent(attachment.id)}`, { method: "DELETE" });
  }

  return (
    <main className={`chat-app${theme === "dark" ? " dark-mode" : ""}${collapsed ? " sidebar-collapsed" : ""}${previewSource ? " source-preview-open" : ""}${drawerOpen ? " drawer-open" : ""}`}>
      {drawerOpen && <div className="drawer-backdrop" aria-hidden="true" onClick={() => setDrawerOpen(false)} />}
      <aside
        className="chat-sidebar"
        id="chat-navigation"
        aria-label="Main navigation"
        role={drawerOpen ? "dialog" : undefined}
        aria-modal={drawerOpen || undefined}
        inert={(isMobileLayout && !drawerOpen) || (isMobileLayout && Boolean(previewSource)) || modalOpen || undefined}
      >
        <div className="sidebar-top">
          <div className="sidebar-brand-row">
            <Link className="chat-brand" href="/" aria-label="SOR Study Assistant home"><BrandLogo /><span className="brand-word">SOR Study Assistant</span></Link>
            <button className="icon-button sidebar-toggle" type="button" onClick={() => setCollapsed(!collapsed)} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}><Icon name="menu" /></button>
            <button ref={drawerCloseRef} className="icon-button drawer-close" type="button" onClick={() => setDrawerOpen(false)} aria-label="Close menu" title="Close menu"><Icon name="close" /></button>
          </div>
          {/* <button className="new-chat-button" type="button" onClick={startNewChat} title="New chat"><Icon name="plus" /><span>New chat</span><kbd>⌘ K</kbd></button> */}
          <div className="sidebar-label">YOUR SPACE</div>
          {/* <button className="nav-item current" type="button" onClick={startNewChat}><Icon name="message" /><span>New conversation</span></button> */}
          <button className="new-chat-button current" type="button" onClick={startNewChat}><Icon name="message" /><span>New conversation</span></button>
          <div className="sidebar-label recent-label">RECENT</div>
          {conversations.length ? <div className="conversation-list" data-tour="history" aria-label="Recent conversations">{conversations.map((conversation) => <div key={conversation.id} className="conversation-entry"><button className={`conversation-item${activeConversationId === conversation.id ? " selected" : ""}`} type="button" onClick={() => void openConversation(conversation)} title={conversation.topic}><Icon name="message" size={15} /><span>{conversation.topic}</span></button><button className="conversation-delete" type="button" aria-label={`Delete conversation: ${conversation.topic}`} title="Delete conversation" disabled={deletingConversationId !== null || deletingAllConversations || isSearching || loadingConversation} onClick={() => { setDrawerOpen(false); setDeleteConfirmation({ type: "conversation", conversation }); }}><Icon name="close" size={13} /></button></div>)}</div> : historyError ? <div className="empty-history history-error" data-tour="history"><span>{historyError}</span><button type="button" onClick={() => void refreshConversations()}>Retry</button></div> : historyLoading ? <div className="empty-history" data-tour="history"><span className="loading-orb" /><span>Loading conversations…</span></div> : <div className="empty-history" data-tour="history"><span className="history-line" /><span>Your conversations<br />will show up here</span></div>}
        </div>
        <div className="sidebar-bottom">
          <Link className="nav-item" href="/upload" title="My resources" data-tour="my-resources"><Icon name="book" /><span>My resources</span></Link>
          <button className="nav-item" type="button" onClick={() => { setDrawerOpen(false); void openSettings(); }} title="Settings"><Icon name="settings" /><span>Settings</span></button>
          <div className="sidebar-footer"><span className="footer-avatar">{user?.name?.trim().charAt(0).toUpperCase() || "S"}</span><span className="footer-brand">SOR Study Assistant</span><span className="footer-plan">FREE</span></div>
        </div>
      </aside>

      <div className={`chat-workspace${previewSource ? " source-preview-open" : ""}`} inert={drawerOpen || modalOpen || undefined}>
      <section className="chat-main" inert={(isMobileLayout && Boolean(previewSource)) || undefined}>
        <header className="chat-header">
          <div className="header-left">
            <button ref={menuButtonRef} className="icon-button header-menu" data-tour="menu" type="button" onClick={openNavigation} aria-label="Open menu" aria-controls="chat-navigation" aria-expanded={drawerOpen}><Icon name="menu" /></button>
            <div className="breadcrumb"><span>Workspace</span><Icon name="chevron" size={14} /><strong>{activeTopic || "New chat"}</strong></div>
          </div>
          <div className="header-actions">
            <Link className="resource-search" href="/resources/search" data-tour="search-resources" aria-label="Search resources" title="Search resources"><Icon name="document" size={16} /><span>Search resources</span></Link>
            <ThemeToggle />
            <span className="header-divider" />
            {isPending ? <span className="profile-loading" /> : user ? (
              <div
                className="account-menu-wrap"
                ref={accountMenuRef}
                // Close when keyboard focus moves outside the menu (e.g. Tab to the composer).
                onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAccountMenuOpen(false); }}
              >
                {/* The whole avatar + name pill opens the menu (the old chevron-only button was hidden on phones). */}
                <button ref={accountTriggerRef} className="account-pill account-trigger" type="button" aria-expanded={accountMenuOpen} aria-controls="account-menu" aria-label={`Account menu for ${user.name || "your account"}`} title="Account" onClick={() => setAccountMenuOpen((open) => !open)}>
                  <span className="account-avatar">{user.image ? <Image src={user.image} alt="" width={30} height={30} unoptimized /> : user.name?.trim().charAt(0).toUpperCase() || "U"}</span>
                  <span className="account-name">{user.name || "Your account"}</span>
                  <span className="account-more" aria-hidden="true"><Icon name="chevron" size={15} /></span>
                </button>
                {accountMenuOpen && <div className="account-menu" id="account-menu">
                  <div className="account-menu-user"><span>{user.name || "Your account"}</span><small>{user.email}</small></div>
                  <Link href="/profile" className="account-menu-item" onClick={() => setAccountMenuOpen(false)}><span className="menu-profile-icon">{user.name?.trim().charAt(0).toUpperCase() || "U"}</span>Go to profile</Link>
                  <button className="account-menu-item signout-item" type="button" onClick={() => void signOutAndRefresh()}><Icon name="arrow" size={15} />Sign out</button>
                </div>}
              </div>
            ) : <div className="auth-actions"><Link href="/auth" className="login-link">Log in</Link><Link href="/auth" className="signup-button">Sign up <Icon name="arrow" size={14} /></Link></div>}
          </div>
        </header>

        <div className={`chat-content${messages.length ? " has-messages" : ""}`}>
          {loadingConversation ? <div className="conversation-loading" role="status"><span className="loading-orb" /> Loading conversation…</div> : messages.length === 0 ? (
            <div className="welcome-block">
              {/* <div className="welcome-spark"><Icon name="spark" size={19} /></div> */}
              <p className="welcome-eyebrow">OPTIMIZED FOR SOR EDUCATION CONTENT!</p>
              <h1>What would you like<br className="desktop-break" /> to <span>discover?</span></h1>
              <p className="welcome-subtitle">Ask a question or explore the resources.</p>
              <div className="suggestion-row" aria-label="Suggested prompts">
                <button type="button" onClick={() => setPrompt("Summarize my resources")}>Summarize my resources <Icon name="arrow" size={14} /></button>
                <button type="button" onClick={() => setPrompt("Find key insights")}>Find key insights <Icon name="arrow" size={14} /></button>
              </div>
            </div>
          ) : (
            <div className="message-list" ref={messageListRef} onScroll={handleMessageScroll} aria-live="polite">{messages.map((message) => message.role === "user" ? (
              <article className="chat-message user-message" key={message.id}><div className="message-avatar">{user?.name?.trim().charAt(0).toUpperCase() || "Y"}</div><div><div className="message-author">You</div><p>{message.text}</p></div></article>
            ) : (
              <article className="chat-message assistant-message" key={message.id}>
                <div className="assistant-avatar"><Icon name="spark" size={15} /></div>
                <div className="assistant-message-body">
                  <div className="message-author">SOR Study Assistant · {message.model || "Answer"}</div>
                  <MarkdownContent text={message.text} className="assistant-markdown" citationIds={message.citations?.map(({ citationId }) => citationId)} onCitationClick={(citationId) => {
                    const source = message.citations?.find((citation) => citation.citationId === citationId);
                    if (source && !openPdfInNewTabOnTouch(source)) setPreviewSource(source);
                  }} />
                  <ExtractionNote summary={message.extraction} />
                  {!!message.results?.length && <details className="sources-disclosure">
                    <summary><span>Sources</span><span className="source-count">{message.results.length} {message.results.length === 1 ? "passage" : "passages"}</span><Icon name="chevron" size={15} /></summary>
                    <div className="source-list">{message.results.map((result, index) => {
                      const citationId = message.citations?.[index]?.citationId ?? `S${index + 1}`;
                      return <section className="retrieved-result" id={`source-${message.id}-${citationId}`} key={result.id}>
                        <div className="retrieved-source">
                          <span className="citation-tag">[{citationId}]</span>
                          <span className="source-icon"><Icon name="book" size={14} /></span>
                          <div className="source-metadata"><SourceLink source={result.source} onOpen={setPreviewSource} /></div>
                          <span className="match-score">{Math.round(result.semanticScore * 100)}% match</span>
                        </div>
                        {result.source.headingPath.length > 0 && <div className="result-heading-path">{result.source.headingPath.join(" / ")}</div>}
                        <MarkdownContent text={result.text} className="result-excerpt source-markdown" />
                      </section>;
                    })}</div>
                  </details>}
                </div>
              </article>
            ))}{isSearching && <div className="searching-indicator" role="status"><span className="loading-orb" />{uploadingAttachments ? " Uploading and preparing attachments…" : " Finding relevant notes and drafting an answer…"}</div>}</div>
          )}

          <div className="composer-wrap">
            {messages.length > 0 && !atBottom && <button className="jump-to-latest" type="button" onClick={() => { setAtBottom(true); scrollToLatest(); }} aria-label="Scroll to the latest message"><Icon name="chevron" size={16} /></button>}
            {notice && <div className="chat-notice" role="status"><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="Dismiss"><Icon name="close" size={14} /></button></div>}
            <form className="composer" data-tour="composer" onSubmit={submitPrompt}>
              {uploadingAttachments && <div className="attachment-upload-progress" role="status" aria-live="polite">
                <span className="attachment-upload-icon"><Icon name="paperclip" size={17} /></span>
                <span className="attachment-upload-details"><strong>{uploadingAttachmentName || "Preparing attachment…"}</strong><span>Uploading and preparing your attachment</span><span className="attachment-upload-track"><i /></span></span>
                <span className="attachment-upload-state"><span className="attachment-upload-spinner" />Processing</span>
              </div>}
              {attached.length > 0 && <div className="attachment-list">{attached.map((attachment) => <span className="attachment-chip" key={attachment.id} title={attachment.chunkCount ? `${attachment.filename} · ${attachment.chunkCount} passages${attachment.extractionMethod ? ` · read with ${EXTRACTION_METHOD_INFO[attachment.extractionMethod].label} (${EXTRACTION_METHOD_INFO[attachment.extractionMethod].summary.toLowerCase()})` : ""}` : `${attachment.filename} · ready to send`}>{attachment.kind === "image" ? "▧ " : ""}{attachment.filename}<button type="button" aria-label={`Remove ${attachment.filename}`} disabled={isSearching || uploadingAttachments} onClick={() => removeAttachment(attachment)}><Icon name="close" size={12} /><span>Remove</span></button></span>)}</div>}
              <textarea ref={inputRef} value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => {
                // Desktop: Enter sends, Shift+Enter adds a line. Touch keyboards: Enter adds a line; the send button sends.
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia("(pointer: coarse)").matches) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} rows={1} enterKeyHint="send" aria-label="Message SOR Study Assistant" placeholder="Ask anything about your resources..." disabled={loadingConversation || isSearching || uploadingAttachments} />
              <div className="composer-toolbar"><div className="composer-tools"><input ref={fileRef} className="visually-hidden" type="file" accept="application/pdf,.pdf,image/jpeg,image/png,image/webp,image/gif" multiple disabled={isSearching || loadingConversation || uploadingAttachments} onChange={(event) => void handleFiles(event.target.files)} /><button className="composer-icon" data-tour="attach" type="button" aria-label="Add PDF or image attachments" title={uploadingAttachments ? "Preparing attachments" : "Add PDFs or images (under 5 MB each)"} disabled={isSearching || loadingConversation || uploadingAttachments} onClick={() => fileRef.current?.click()}><Icon name="plus" size={19} /></button><span className="tool-separator" /><button className="search-mode" type="button" onClick={() => setNotice("Search is scoped to your workspace resources.")}><Icon name="search" size={15} /><span>Search</span></button></div><div className="composer-submit-group"><span className="composer-hint">{uploadingAttachments ? "Preparing attachments…" : "Enter to send · Shift+Enter for a new line"}</span><button className="send-button" type="submit" aria-label="Send message" disabled={isSearching || loadingConversation || uploadingAttachments || !prompt.trim()}><Icon name="arrow" size={18} /></button></div></div>
            </form>
            <p className="composer-caption">SOR Study Assistant can make mistakes. Check important information against your sources.</p>
          </div>
        </div>
      </section>
      <SourcePreviewPanel source={previewSource} onClose={() => setPreviewSource(null)} modal={isMobileLayout} />
      </div>
      {settingsOpen && <div className="settings-backdrop" inert={deleteConfirmation !== null || undefined} onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
        <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <div className="settings-heading"><div><p className="settings-kicker">WORKSPACE PREFERENCES</p><h2 id="settings-title">AI model</h2></div><button className="settings-close" type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings"><Icon name="close" size={17} /></button></div>
          <p className="settings-description">Choose which configured model writes answers from your lecture notes.</p>
          {loadingModels ? <div className="models-loading" role="status"><span className="loading-orb" /> Loading available models…</div> : modelError ? <div className="model-error" role="alert">{modelError}<button type="button" onClick={() => { setAvailableModels([]); void openSettings(); }}>Try again</button></div> : availableModels.length ? <label className="model-select-label" htmlFor="ai-model-select">Answer model<select id="ai-model-select" value={selectedModel} onChange={(event) => changeModel(event.target.value)}>{availableModels.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}</select><span>Applies to new messages. Your selection is saved in this browser.</span></label> : <p className="settings-description">No models are configured.</p>}
          <div className="settings-danger-zone"><div><strong>Conversation history</strong><span>Delete every saved conversation and its messages.</span></div><button className="settings-delete-all" type="button" disabled={!conversations.length || deletingAllConversations || isSearching || loadingConversation} onClick={() => setDeleteConfirmation({ type: "all" })}>Delete all conversations</button></div>
          <div className="settings-footer"><span>Model credentials stay on the server.</span><button type="button" onClick={() => setSettingsOpen(false)}>Done</button></div>
        </section>
      </div>}
      {deleteConfirmation && <div className="delete-confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !deletingAllConversations && !deletingConversationId) setDeleteConfirmation(null); }}>
        <section className="delete-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-confirm-title" aria-describedby="delete-confirm-description">
          <span className="delete-confirm-icon"><Icon name="close" size={18} /></span>
          <h2 id="delete-confirm-title">{deleteConfirmation.type === "all" ? "Delete all conversations?" : "Delete this conversation?"}</h2>
          <p id="delete-confirm-description">{deleteConfirmation.type === "all" ? "This permanently deletes all saved conversations, messages, and their chat attachments." : <>“{deleteConfirmation.conversation.topic}” and its messages and chat attachments will be permanently deleted.</>}</p>
          <div className="delete-confirm-actions"><button className="delete-confirm-cancel" type="button" disabled={deletingAllConversations || deletingConversationId !== null} onClick={() => setDeleteConfirmation(null)}>Cancel</button><button className="delete-confirm-submit" type="button" disabled={deletingAllConversations || deletingConversationId !== null} onClick={() => deleteConfirmation.type === "all" ? void deleteAllConversations() : void deleteConversation(deleteConfirmation.conversation)}>{deletingAllConversations || deletingConversationId ? "Deleting…" : "Delete"}</button></div>
        </section>
      </div>}
      {tourOpen && !historyLoading && !loadingConversation && !modalOpen && !drawerOpen && <GuidedTour steps={CHAT_TOUR_STEPS} onClose={closeTour} />}
    </main>
  );
}
