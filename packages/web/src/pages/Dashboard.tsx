import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth";
import { api } from "../api";
import { DeckPicker } from "../components/DeckPicker";

export function Dashboard() {
  const { user, logout, updateDefaultDeck } = useAuth();
  const { data: rooms = null } = useQuery({
    queryKey: ["myRooms"],
    queryFn: async () => (await api.myRooms()).rooms,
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
                <li key={r.id}>
                  <Link to={`/r/${r.id}`} className="session-row">
                    <span className="session-name">{r.name}</span>
                    <span className="session-meta muted small">
                      {r.finishedCount}/{r.roundCount} rounds ·{" "}
                      {new Date(r.createdAt).toLocaleDateString()}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
