import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../auth";
import { api, type RoomSummary } from "../api";
import { DeckPicker } from "../components/DeckPicker";
import { Modal } from "../components/Modal";

export function Dashboard() {
  const { user, logout, updateDefaultDeck } = useAuth();
  const qc = useQueryClient();
  const { data: rooms = null } = useQuery({
    queryKey: ["myRooms"],
    queryFn: async () => (await api.myRooms()).rooms,
  });

  const [pendingDelete, setPendingDelete] = useState<RoomSummary | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => api.deleteRoom(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["myRooms"] });
      setPendingDelete(null);
    },
  });

  return (
    <div className="page">
      <header className="topbar">
        <Link to="/" className="brand">
          🃏 pokerface
        </Link>
        <nav className="topbar-nav">
          <span className="muted small">{user?.email}</span>
          <Link to="/" className="primary sm">
            New session
          </Link>
          <button className="ghost" onClick={logout}>
            Sign out
          </button>
        </nav>
      </header>

      <main className="dashboard">
        <section className="card-panel">
          <h2>Default deck</h2>
          <p className="muted small">Applied to new sessions you create. You can still switch per session.</p>
          <DeckPicker value={user?.defaultDeck ?? []} onChange={updateDefaultDeck} />
        </section>

        <section>
          <h2>Your sessions</h2>
          {rooms === null ? (
            <p className="muted">Loading…</p>
          ) : rooms.length === 0 ? (
            <p className="muted">
              No sessions yet. <Link to="/">Start one →</Link>
            </p>
          ) : (
            <ul className="session-list">
              {rooms.map((r) => (
                <li key={r.id} className="session-item">
                  <Link to={`/r/${r.id}`} className="session-row">
                    <span className="session-name">{r.name}</span>
                    <span className="session-meta muted small">
                      {r.finishedCount}/{r.roundCount} rounds ·{" "}
                      {new Date(r.createdAt).toLocaleDateString()}
                    </span>
                  </Link>
                  <button
                    className="session-delete"
                    aria-label={`Delete ${r.name}`}
                    title="Delete session"
                    onClick={() => setPendingDelete(r)}
                  >
                    🗑
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      {pendingDelete && (
        <Modal title="Delete session?" onClose={() => !del.isPending && setPendingDelete(null)}>
          <p className="muted">
            <strong className="text-strong">{pendingDelete.name}</strong> and all of its rounds and recorded
            votes will be permanently deleted. This can’t be undone.
          </p>
          {del.isError && (
            <p className="error-text">
              {del.error instanceof Error ? del.error.message : "Could not delete the session"}
            </p>
          )}
          <div className="modal-actions">
            <button className="ghost" disabled={del.isPending} onClick={() => setPendingDelete(null)}>
              Cancel
            </button>
            <button className="danger" disabled={del.isPending} onClick={() => del.mutate(pendingDelete.id)}>
              {del.isPending ? "Deleting…" : "Delete session"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
