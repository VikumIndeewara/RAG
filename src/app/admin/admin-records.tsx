"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ExtractionBadge } from "@/components/extraction-badge";
import type { ExtractionMethod } from "@/lib/processor/extraction-methods";

type AdminUser = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  documents: number;
  conversations: number;
  lastActive: string | null;
  signedIn: boolean;
};

type AdminDocument = {
  id: string;
  title: string;
  filename: string;
  owner: { id: string; name: string; email: string | null } | null;
  status: string;
  pageCount: number | null;
  extractionMethod: ExtractionMethod | null;
  bytes: number | null;
  chunkCount: number;
  createdAt: string;
  description: { topics: string[]; opening: string | null };
};

const formatDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const formatSize = (bytes: number | null) => bytes === null ? null : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * Loads an admin list endpoint, redirecting to sign-in on 401. `loading` is
 * tracked separately from `items`, so a failed request shows its error and a
 * Retry button instead of "Loading…" forever.
 */
function useAdminList<T>(url: string, key: string) {
  const router = useRouter();
  const [items, setItems] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetch(url, { cache: "no-store" }).then(async (response) => {
      if (!active) return;
      if (response.status === 401) { router.replace("/admin/login"); return; }
      if (!response.ok) {
        const failure = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(failure.error || "Could not load the list.");
      }
      // A broken success body must surface as an error, not an empty list.
      const payload = await response.json() as Record<string, unknown>;
      // refresh() and retry() clear the previous list error before each request.
      if (active) setItems((payload[key] as T[]) ?? []);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load the list.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt, key, router, url]);

  const retry = useCallback(() => {
    setError("");
    setLoading(true);
    setAttempt((value) => value + 1);
  }, []);

  // After a change, discard any request still in flight (it could restore a
  // deleted row) and quietly fetch a fresh list.
  const refresh = useCallback(() => {
    setError("");
    setAttempt((value) => value + 1);
  }, []);

  return { items, setItems, loading, error, retry, refresh };
}

/** A failed delete, kept apart from list-loading errors so a reload can't hide it. */
function ActionError({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  if (!message) return null;
  return <div className="admin-error admin-banner admin-list-error" role="alert"><span>{message}</span><button className="admin-cancel-button" type="button" onClick={onDismiss}>Dismiss</button></div>;
}

function ListStatus({ loading, error, retry, label }: { loading: boolean; error: string; retry: () => void; label: string }) {
  if (loading) return <p className="admin-loading" role="status">Loading {label}…</p>;
  if (error) return <div className="admin-error admin-banner admin-list-error" role="alert"><span>{error}</span><button className="admin-cancel-button" type="button" onClick={retry}>Retry</button></div>;
  return null;
}

/** Two-step delete: the first click asks for confirmation, the second deletes. */
export function DeleteButton({ label, warning, onConfirm }: { label: string; warning: string; onConfirm: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirming) {
    return <button className="admin-delete-button" type="button" onClick={() => setConfirming(true)}>{label}</button>;
  }
  return <div className="admin-delete-confirm" role="group" aria-label={`Confirm: ${label}`}>
    <p>{warning}</p>
    <div>
      <button className="admin-delete-button is-confirm" type="button" disabled={busy} onClick={() => {
        setBusy(true);
        void onConfirm().finally(() => { setBusy(false); setConfirming(false); });
      }}>{busy ? "Deleting…" : "Yes, delete"}</button>
      <button className="admin-cancel-button" type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
    </div>
  </div>;
}

async function deleteRecord(url: string) {
  const response = await fetch(url, { method: "DELETE" });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error || "The delete failed.");
}

export function UsersPanel({ onChanged }: { onChanged: () => void }) {
  const { items: users, setItems, loading, error, retry, refresh } = useAdminList<AdminUser>("/api/admin/users", "users");
  const [actionError, setActionError] = useState("");

  async function remove(target: AdminUser) {
    try {
      await deleteRecord(`/api/admin/users/${encodeURIComponent(target.id)}`);
      setItems((current) => current?.filter((item) => item.id !== target.id) ?? null);
      refresh();
      onChanged();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "The user could not be deleted.");
    }
  }

  return <section className="admin-records" aria-labelledby="admin-users-title">
    <div className="admin-records-heading">
      <h2 id="admin-users-title">Users</h2>
      {users && <span>{users.length.toLocaleString()} registered · {users.filter((item) => item.signedIn).length} signed in</span>}
    </div>
    <ActionError message={actionError} onDismiss={() => setActionError("")} />
    <ListStatus loading={loading} error={error} retry={retry} label="users" />
    {!users ? null : users.length === 0 ? <p className="admin-import-empty">No users yet.</p> : (
      <ul className="admin-record-list">
        {users.map((item) => <li className="admin-import-card admin-record" key={item.id}>
          <div className="admin-record-main">
            <div className="admin-record-title">
              <strong>{item.name || "Unnamed user"}</strong>
              <span className={`admin-import-status ${item.signedIn ? "status-completed" : ""}`}>{item.signedIn ? "Signed in" : "Signed out"}</span>
            </div>
            <span className="admin-record-meta">{item.email}</span>
            <span className="admin-record-meta">
              {item.documents} {item.documents === 1 ? "document" : "documents"} · {item.conversations} {item.conversations === 1 ? "conversation" : "conversations"} · joined {formatDate(item.createdAt)}{item.lastActive ? ` · last active ${formatDate(item.lastActive)}` : ""}
            </span>
          </div>
          <DeleteButton
            label="Delete user"
            warning={`This permanently deletes ${item.name || "this user"}'s account, ${item.documents} uploaded ${item.documents === 1 ? "document" : "documents"} and ${item.conversations} ${item.conversations === 1 ? "conversation" : "conversations"}, and signs them out everywhere. Shared documents are kept.`}
            onConfirm={() => remove(item)}
          />
        </li>)}
      </ul>
    )}
  </section>;
}

export function DocumentsPanel({ onChanged }: { onChanged: () => void }) {
  const { items: documents, setItems, loading, error, retry, refresh } = useAdminList<AdminDocument>("/api/admin/documents", "documents");
  const [actionError, setActionError] = useState("");
  const [filter, setFilter] = useState("");

  const groups = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    const visible = (documents ?? []).filter((item) => !query || [item.title, item.filename, item.owner?.name ?? "shared", item.owner?.email ?? ""]
      .some((value) => value.toLocaleLowerCase().includes(query)));
    const byOwner = new Map<string, { label: string; detail: string | null; items: AdminDocument[] }>();
    for (const item of visible) {
      const key = item.owner?.id ?? "shared";
      const group = byOwner.get(key) ?? { label: item.owner ? item.owner.name : "Shared with everyone", detail: item.owner ? item.owner.email : "Imported from Google Drive; visible to all users", items: [] };
      group.items.push(item);
      byOwner.set(key, group);
    }
    return [...byOwner.entries()].sort(([a], [b]) => (a === "shared" ? -1 : b === "shared" ? 1 : 0)).map(([, group]) => group);
  }, [documents, filter]);

  async function remove(target: AdminDocument) {
    try {
      await deleteRecord(`/api/admin/documents/${encodeURIComponent(target.id)}`);
      setItems((current) => current?.filter((item) => item.id !== target.id) ?? null);
      refresh();
      onChanged();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "The document could not be deleted.");
    }
  }

  return <section className="admin-records" aria-labelledby="admin-documents-title">
    <div className="admin-records-heading">
      <h2 id="admin-documents-title">Resources</h2>
      {documents && <span>{documents.length.toLocaleString()} documents · {documents.filter((item) => !item.owner).length} shared</span>}
    </div>
    <input className="admin-records-filter" type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter by title, file name or owner" aria-label="Filter documents" />
    <ActionError message={actionError} onDismiss={() => setActionError("")} />
    <ListStatus loading={loading} error={error} retry={retry} label="documents" />
    {!documents ? null : groups.length === 0 ? <p className="admin-import-empty">{filter ? "No documents match the filter." : "No documents yet."}</p> : groups.map((group) => (
      <div className="admin-record-group" key={group.label + (group.detail ?? "")}>
        <h3>{group.label} <span>{group.items.length} {group.items.length === 1 ? "document" : "documents"}{group.detail ? ` · ${group.detail}` : ""}</span></h3>
        <ul className="admin-record-list">
          {group.items.map((item) => <li className="admin-import-card admin-record" key={item.id}>
            <div className="admin-record-main">
              <div className="admin-record-title">
                <strong>{item.title}</strong>
                <ExtractionBadge method={item.extractionMethod} />
                {item.status !== "indexed" && <span className="admin-import-status status-failed">{item.status}</span>}
              </div>
              <span className="admin-record-meta">
                {[item.filename, item.pageCount ? `${item.pageCount} ${item.pageCount === 1 ? "page" : "pages"}` : null, `${item.chunkCount} passages`, formatSize(item.bytes), `added ${formatDate(item.createdAt)}`].filter(Boolean).join(" · ")}
              </span>
              {item.description.topics.length > 0 && <p className="admin-record-topics"><span>Covers:</span> {item.description.topics.join(" · ")}</p>}
              {item.description.opening && <p className="admin-record-excerpt">{item.description.opening}</p>}
              {!item.description.topics.length && !item.description.opening && <p className="admin-record-excerpt">No extracted text.</p>}
            </div>
            <DeleteButton
              label="Delete resource"
              warning={`This permanently deletes "${item.title}" and its ${item.chunkCount} searchable passages${item.owner ? ` from ${item.owner.name}'s workspace` : " for all users"}. Past chat answers keep their text.`}
              onConfirm={() => remove(item)}
            />
          </li>)}
        </ul>
      </div>
    ))}
  </section>;
}

/**
 * Pop-up window for the Users or Resources list. A native modal <dialog>: the
 * page behind is inert, Escape or the backdrop closes it, and the browser
 * returns focus to the card that opened it. Full screen on phones.
 */
export function RecordsDialog({ panel, onClose, onChanged }: { panel: "users" | "documents" | null; onClose: () => void; onChanged: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (panel && !dialog.open) dialog.showModal();
    if (!panel && dialog.open) dialog.close();
  }, [panel]);

  return <dialog
    ref={dialogRef}
    className="admin-records-dialog"
    aria-labelledby={panel === "users" ? "admin-users-title" : "admin-documents-title"}
    onClose={onClose}
    // mousedown, not click: a text selection that starts inside and ends on the backdrop
    // produces a click targeting the dialog, which would close it by accident.
    onMouseDown={(event) => { if (event.target === dialogRef.current) onClose(); }}
  >
    {panel && <div className="admin-records-dialog-body">
      <button className="admin-dialog-close" type="button" aria-label="Close" onClick={onClose}>×</button>
      {panel === "users" ? <UsersPanel onChanged={onChanged} /> : <DocumentsPanel onChanged={onChanged} />}
    </div>}
  </dialog>;
}
