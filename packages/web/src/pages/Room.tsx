import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  TIMER_OPTIONS,
  type CardValue,
  type RecordedVote,
  type Round,
  type RoomState,
} from "@pokerface/shared";
import { useAuth } from "../auth";
import { api } from "../api";
import { useRoom, type UseRoom } from "../useRoom";
import { getStoredName, storeName } from "../name";
import { DeckPicker } from "../components/DeckPicker";
import { Modal } from "../components/Modal";
import { primeAudio, tick, chime } from "../sound";
import { roundsToCsv, roundsToText, downloadText, slugify } from "../export";

export function Room() {
  const { roomId = "" } = useParams();
  const { user } = useAuth();
  const [name, setName] = useState(getStoredName);

  // Confirm the room exists and seed finished-round history before connecting.
  const detail = useQuery({
    queryKey: ["room", roomId],
    queryFn: () => api.roomDetail(roomId),
  });
  const seedHistory: Record<string, RecordedVote[]> = detail.data?.history ?? {};

  if (detail.isError) {
    return (
      <div className="center">
        <div className="card-panel">
          <h1>Session not found</h1>
          <p className="muted">This session doesn’t exist, or it was an anonymous session that has expired.</p>
          <Link to="/" className="primary">
            Start a new session
          </Link>
        </div>
      </div>
    );
  }

  if (!name.trim()) {
    return <NameGate suggested={user?.email.split("@")[0] ?? ""} onSubmit={(n) => (storeName(n), setName(n))} />;
  }

  return <RoomLive roomId={roomId} name={name} seedHistory={seedHistory} onRename={(n) => (storeName(n), setName(n))} />;
}

function NameGate({ suggested, onSubmit }: { suggested: string; onSubmit: (n: string) => void }) {
  const [value, setValue] = useState(suggested);
  return (
    <div className="center">
      <div className="card-panel">
        <h1>Join session</h1>
        <p className="muted">Pick a name your team will recognize.</p>
        <label>
          Your name
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. Ada"
            onKeyDown={(e) => e.key === "Enter" && value.trim() && onSubmit(value.trim())}
          />
        </label>
        <button className="primary" disabled={!value.trim()} onClick={() => onSubmit(value.trim())}>
          Join
        </button>
      </div>
    </div>
  );
}

function RoomLive(props: {
  roomId: string;
  name: string;
  seedHistory: Record<string, RecordedVote[]>;
  onRename: (n: string) => void;
}) {
  const { user, logout } = useAuth();
  const room = useRoom(props.roomId, props.name, props.seedHistory);
  const state = room.room;
  const you = state?.users.find((u) => u.id === room.youId);
  const activeRound = state?.rounds.find((r) => r.id === state.activeRoundId) ?? null;
  const alone = (state?.users.length ?? 0) <= 1;

  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (room.notice) {
      setToast(room.notice);
      const t = setTimeout(() => setToast(null), 4000);
      return () => clearTimeout(t);
    }
  }, [room.notice]);

  const finished = state?.rounds.filter((r) => r.status === "finished").length ?? 0;
  const total = state?.rounds.length ?? 0;

  return (
    <div className="room">
      <header className="topbar">
        <Link to="/" className="brand" onClick={() => primeAudio()}>
          🃏
        </Link>
        <div className="room-title">
          <strong>{state?.name ?? "Session"}</strong>
          {total > 0 && (
            <span className="muted small">
              {" "}
              · {finished}/{total} rounds done
            </span>
          )}
        </div>
        <div className="topbar-nav">
          {state && <TimerBadge endsAt={state.timerEndsAt} />}
          {user && (
            <Link to="/app" className="ghost sm">
              My sessions
            </Link>
          )}
          {user && (
            <button className="ghost sm" onClick={logout} title="Sign out">
              Sign out
            </button>
          )}
          <InviteButton />
          <span className={`status status-${room.status}`}>
            {room.status === "open" ? "● live" : room.status === "connecting" ? "○ connecting" : "○ offline"}
          </span>
        </div>
      </header>

      {toast && <div className="toast">{toast}</div>}
      {room.error && <div className="toast error">{room.error}</div>}

      <div className="room-body">
        <main className="room-main">
          {state && (
            <div className="session-status">
              <SessionBadge ephemeral={state.ephemeral} expiresAt={state.expiresAt} />
              {state.youAreFacilitator && (
                <span
                  className="facilitator-pill"
                  title="You can reveal cards, run the timer, set estimates and manage rounds."
                >
                  ★ Facilitating
                </span>
              )}
            </div>
          )}
          {activeRound ? (
            <>
              <ActiveRound round={activeRound} />
              {state && (
                <Seats
                  state={state}
                  youId={room.youId}
                  canControl={state.youAreFacilitator}
                  onPass={room.passFacilitator}
                />
              )}
              {state && state.users.length > 1 && (
                <p className="seat-legend muted small">★ = facilitator (runs the session)</p>
              )}
              {alone && <InviteNudge />}
              {state?.revealed && <Results state={state} />}
            </>
          ) : total === 0 ? (
            <p className="muted center-text">No rounds yet — add tasks below.</p>
          ) : (
            state && (
              <SessionComplete
                state={state}
                history={room.history}
                canControl={state.youAreFacilitator}
                onReopen={room.activateRound}
              />
            )
          )}
        </main>

        {state && (
          <RoundsSidebar
            name={state.name}
            rounds={state.rounds}
            history={room.history}
            canControl={state.youAreFacilitator}
            historyPrivate={!state.ephemeral && !state.youAreFacilitator}
            onActivate={room.activateRound}
          />
        )}
      </div>

      <footer className="room-footer">
        {state && (
          <Deck
            deck={state.deck}
            selected={you?.vote ?? null}
            hasVoted={you?.hasVoted ?? false}
            revealed={state.revealed}
            disabled={!activeRound}
            onPick={(v) => {
              primeAudio();
              room.vote(v);
            }}
          />
        )}

        <div className="footer-row">
          <YourName name={props.name} onChange={(n) => (props.onRename(n), room.rename(n))} />
          {state?.youAreFacilitator && activeRound && <FacilitatorBar state={state} room={room} round={activeRound} />}
        </div>

        {state?.youAreFacilitator && <FacilitatorExtras state={state} room={room} />}
      </footer>
    </div>
  );
}

// ---- Active round header ----
function ActiveRound({ round }: { round: Round }) {
  return (
    <div className="active-round">
      <span className="round-badge">Now estimating</span>
      <h2>{round.title}</h2>
      {round.url && (
        <a href={round.url} target="_blank" rel="noreferrer" className="round-link">
          {round.url} ↗
        </a>
      )}
    </div>
  );
}

// ---- Seats / table ----
function Seats({
  state,
  youId,
  canControl,
  onPass,
}: {
  state: RoomState;
  youId: string | null;
  canControl: boolean;
  onPass: (id: string) => void;
}) {
  return (
    <ul className="seats">
      {state.users.map((u) => {
        const isYou = u.id === youId;
        // Before reveal everyone else shows only "voted"; you see your own card.
        const showValue = state.revealed || (isYou && u.vote != null);
        return (
          <li key={u.id} className={`seat ${isYou ? "you" : ""}`}>
            <div
              className={`chip ${
                state.revealed ? "revealed" : isYou && u.vote != null ? "mine" : u.hasVoted ? "voted" : ""
              }`}
            >
              {showValue ? u.vote ?? "–" : u.hasVoted ? "✓" : ""}
            </div>
            <span className="seat-name">
              {u.isFacilitator && <span title="Facilitator">★ </span>}
              {isYou ? "You" : u.name}
            </span>
            {canControl && !isYou && !u.isFacilitator && (
              <button
                className="seat-pass"
                title={`Make ${u.name} a facilitator`}
                onClick={() => onPass(u.id)}
              >
                Make facilitator
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---- Export (CSV / text) ----
function ExportButtons({
  name,
  rounds,
  history,
  compact,
}: {
  name: string;
  rounds: Round[];
  history: Record<string, RecordedVote[]>;
  compact?: boolean;
}) {
  if (rounds.filter((r) => r.status === "finished").length === 0) return null;
  const base = slugify(name);
  return (
    <div className={`export-buttons ${compact ? "compact" : ""}`}>
      <button
        className="ghost sm"
        onClick={() => downloadText(`${base}.csv`, roundsToCsv(rounds, history), "text/csv")}
      >
        ⬇ CSV
      </button>
      <button
        className="ghost sm"
        onClick={() => downloadText(`${base}.txt`, roundsToText(rounds, history), "text/plain")}
      >
        ⬇ Text
      </button>
    </div>
  );
}

// ---- Session complete summary ----
function SessionComplete({
  state,
  history,
  canControl,
  onReopen,
}: {
  state: RoomState;
  history: Record<string, RecordedVote[]>;
  canControl: boolean;
  onReopen: (roundId: string) => void;
}) {
  const rounds = state.rounds;
  const estimated = rounds.filter((r) => r.estimate != null).length;
  return (
    <div className="session-complete">
      <div className="complete-hero">
        <span className="complete-emoji">🎉</span>
        <h2>Session complete</h2>
        <p className="muted">
          {rounds.length} round{rounds.length === 1 ? "" : "s"} estimated · {estimated} with an agreed estimate
        </p>
        <ExportButtons name={state.name} rounds={rounds} history={history} />
      </div>
      <ul className="summary-list">
        {rounds.map((r) => (
          <li key={r.id} className="summary-row">
            <span className="summary-title" title={r.title}>
              {r.title}
            </span>
            {r.estimate != null ? (
              <span className="summary-estimate">{r.estimate}</span>
            ) : (
              <span className="muted small">no estimate</span>
            )}
            {canControl && (
              <button className="ghost sm" onClick={() => onReopen(r.id)}>
                Re-open
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- Results after reveal ----
function computeResults(state: RoomState) {
  const votes = state.users.map((u) => u.vote).filter((v): v is CardValue => v != null);
  const nums = votes.filter((v) => /^-?\d+(\.\d+)?$/.test(v)).map(Number);
  const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
  const counts = new Map<string, number>();
  for (const v of votes) counts.set(v, (counts.get(v) ?? 0) + 1);
  const distribution = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const agreement = distribution.length === 1 && votes.length > 1;
  const suggested = distribution[0]?.[0] ?? null;
  return { avg, distribution, agreement, suggested };
}

function Results({ state }: { state: RoomState }) {
  const { avg, distribution, agreement } = useMemo(() => computeResults(state), [state]);
  return (
    <div className="results">
      {avg != null && (
        <div className="stat">
          <span className="stat-label">Average</span>
          <span className="stat-value">{avg.toFixed(1)}</span>
        </div>
      )}
      <div className="distribution">
        {distribution.map(([value, count]) => (
          <div key={value} className="dist-item">
            <span className="dist-card">{value}</span>
            <span className="dist-count muted small">
              {count} vote{count > 1 ? "s" : ""}
            </span>
          </div>
        ))}
      </div>
      {agreement && <div className="agreement">🎉 Consensus!</div>}
    </div>
  );
}

// ---- Deck of cards ----
function Deck(props: {
  deck: CardValue[];
  selected: CardValue | null;
  hasVoted: boolean;
  revealed: boolean;
  disabled: boolean;
  onPick: (v: CardValue) => void;
}) {
  const locked = props.disabled || props.revealed;
  const hint = props.disabled
    ? null
    : props.revealed
    ? "Cards revealed"
    : props.selected != null
    ? "You picked"
    : "Pick a card to vote";
  const legend = [
    props.deck.includes("?") && "? = unsure",
    props.deck.includes("☕") && "☕ = need a break",
  ].filter(Boolean);
  return (
    <div className="deck-wrap">
      <div className={`deck ${locked ? "disabled" : ""}`}>
        {props.deck.map((value) => {
          const isSelected = props.selected === value;
          return (
            <button
              key={value}
              className={`playing-card ${isSelected ? "selected" : ""}`}
              disabled={locked}
              aria-pressed={isSelected}
              onClick={() => props.onPick(value)}
            >
              {value}
              {isSelected && <span className="card-check" aria-hidden>✓</span>}
            </button>
          );
        })}
      </div>
      {hint && (
        <p className="deck-hint">
          {hint}
          {props.selected != null && !props.revealed && <strong className="deck-hint-pick"> {props.selected}</strong>}
        </p>
      )}
      {legend.length > 0 && <p className="deck-legend muted small">{legend.join("  ·  ")}</p>}
    </div>
  );
}

// ---- Facilitator: reveal / finish / estimate ----
function FacilitatorBar({ state, room, round }: { state: RoomState; room: UseRoom; round: Round }) {
  const results = useMemo(() => computeResults(state), [state]);
  const [estimate, setEstimate] = useState<string>("");
  useEffect(() => {
    if (state.revealed && results.suggested) setEstimate(results.suggested);
  }, [state.revealed, results.suggested]);

  if (!state.revealed) {
    const anyVotes = state.users.some((u) => u.hasVoted);
    const pendingCount = state.rounds.filter((r) => r.status === "pending").length;
    return (
      <div className="facilitator-bar">
        <TimerControls room={room} running={state.timerEndsAt != null} />
        {pendingCount > 0 && (
          <button className="ghost" onClick={room.skipRound} title="Send this round to the bottom of the queue">
            Skip ↓
          </button>
        )}
        <button className="primary" onClick={room.reveal} disabled={!anyVotes}>
          Reveal cards
        </button>
      </div>
    );
  }

  return (
    <div className="facilitator-bar">
      <button className="ghost" onClick={room.reset}>
        Re-vote
      </button>
      <label className="estimate-select">
        Agreed
        <select value={estimate} onChange={(e) => setEstimate(e.target.value)}>
          <option value="">—</option>
          {state.deck.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <button className="primary" onClick={() => room.finishRound(estimate || null)}>
        Finish & next →
      </button>
    </div>
  );
}

function TimerControls({ room, running }: { room: UseRoom; running: boolean }) {
  if (running)
    return (
      <button className="ghost" onClick={room.cancelTimer}>
        Stop timer
      </button>
    );
  return (
    <div className="timer-controls">
      <span className="muted small">Timer:</span>
      {TIMER_OPTIONS.map((s) => (
        <button
          key={s}
          className="chip-btn"
          onClick={() => {
            primeAudio();
            room.startTimer(s);
          }}
        >
          {s >= 60 ? `${s / 60}m` : `${s}s`}
        </button>
      ))}
    </div>
  );
}

// ---- Facilitator: deck switch + add rounds ----
function FacilitatorExtras({ state, room }: { state: RoomState; room: UseRoom }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="facilitator-extras">
      <div className="fx-group">
        <span className="muted small">Deck:</span>
        <DeckPicker value={state.deck} onChange={room.setDeck} />
      </div>
      <div className="fx-group">
        <button className="ghost sm" onClick={() => setAdding(true)}>
          + Add tasks
        </button>
      </div>
      {adding && (
        <AddTasksModal
          onClose={() => setAdding(false)}
          onAdd={(text) => {
            room.addRounds(text);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function AddTasksModal({ onClose, onAdd }: { onClose: () => void; onAdd: (text: string) => void }) {
  const [text, setText] = useState("");
  const submit = () => {
    if (text.trim()) onAdd(text);
    else onClose();
  };
  return (
    <Modal title="Add tasks" onClose={onClose}>
      <p className="muted small">
        Paste task links or plain lines — each becomes a new round at the bottom of the queue.
      </p>
      <textarea
        autoFocus
        rows={7}
        value={text}
        placeholder={"https://your.atlassian.net/browse/PROJ-123\nhttps://linear.app/acme/issue/ENG-45\nUX review of the new onboarding"}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="modal-actions">
        <button className="ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="primary" disabled={!text.trim()} onClick={submit}>
          Add rounds
        </button>
      </div>
    </Modal>
  );
}

// ---- Rounds sidebar with history ----
function RoundsSidebar(props: {
  name: string;
  rounds: Round[];
  history: Record<string, RecordedVote[]>;
  canControl: boolean;
  historyPrivate: boolean;
  onActivate: (roundId: string) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <aside className="rounds-sidebar">
      <div className="rounds-sidebar-head">
        <h3>Rounds</h3>
        <ExportButtons name={props.name} rounds={props.rounds} history={props.history} compact />
      </div>
      <ol className="rounds-list">
        {props.rounds.map((r) => {
          const votes = props.history[r.id];
          const isOpen = openId === r.id;
          return (
            <li key={r.id} className={`round-item ${r.status}`}>
              <div
                className="round-head"
                onClick={() => setOpenId(isOpen ? null : r.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setOpenId(isOpen ? null : r.id);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
              >
                <span className={`round-dot ${r.status}`} />
                <span className="round-title" title={r.title}>
                  {r.title}
                </span>
                {r.status === "finished" && r.estimate && <span className="round-estimate">{r.estimate}</span>}
                {r.status === "active" && <span className="round-now">now</span>}
              </div>
              {isOpen && (
                <div className="round-detail">
                  {r.url && (
                    <a href={r.url} target="_blank" rel="noreferrer" className="muted small">
                      {r.url} ↗
                    </a>
                  )}
                  {r.status === "finished" && votes && votes.length > 0 && (
                    <ul className="vote-list">
                      {votes.map((v, i) => (
                        <li key={i}>
                          <span>{v.name}</span>
                          <span className="vote-val">{v.value}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {r.status === "finished" && props.historyPrivate && !(votes && votes.length > 0) && (
                    <p className="muted small">🔒 Vote details are visible to the room owner.</p>
                  )}
                  {props.canControl && r.status !== "active" && (
                    <button className="ghost sm" onClick={() => props.onActivate(r.id)}>
                      {r.status === "finished" ? "Re-open" : "Start this round"}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

// ---- Small pieces ----
function TimerBadge({ endsAt }: { endsAt: number | null }) {
  const [remaining, setRemaining] = useState(0);
  const lastSecond = useRef<number>(-1);

  useEffect(() => {
    if (endsAt == null) {
      lastSecond.current = -1;
      setRemaining(0);
      return;
    }
    const update = () => {
      const ms = endsAt - Date.now();
      const secs = Math.max(0, Math.ceil(ms / 1000));
      setRemaining(secs);
      if (secs !== lastSecond.current) {
        if (secs > 0) tick();
        else if (lastSecond.current > 0) chime();
        lastSecond.current = secs;
      }
    };
    update();
    const id = setInterval(update, 200);
    return () => clearInterval(id);
  }, [endsAt]);

  if (endsAt == null || remaining <= 0) return null;
  return <span className={`timer-badge ${remaining <= 5 ? "urgent" : ""}`}>⏱ {remaining}s</span>;
}

function useCopyLink(): [boolean, () => void] {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
    } catch {
      /* clipboard blocked — the URL is still in the address bar */
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return [copied, copy];
}

function InviteButton() {
  const [copied, copy] = useCopyLink();
  return (
    <button className="ghost" onClick={copy}>
      {copied ? "Copied!" : "Invite"}
    </button>
  );
}

// Shown while you're the only participant, so the meeting can actually start.
function InviteNudge() {
  const [copied, copy] = useCopyLink();
  return (
    <div className="invite-nudge">
      <span className="invite-nudge-emoji" aria-hidden>
        👋
      </span>
      <div>
        <strong>You're the only one here.</strong>
        <p className="muted small">Share the link so your team can join and vote.</p>
      </div>
      <button className="primary sm" onClick={copy}>
        {copied ? "Link copied!" : "Copy invite link"}
      </button>
    </div>
  );
}

// A badge in the header showing whether this session is saved or temporary.
function SessionBadge({ ephemeral, expiresAt }: { ephemeral: boolean; expiresAt: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!ephemeral) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [ephemeral]);

  if (!ephemeral) {
    return (
      <span className="session-badge saved" title="Saved to the owner's account with full history.">
        ● Saved
      </span>
    );
  }
  const label = expiresAt ? `Temporary · ${formatLeft(expiresAt - now)}` : "Temporary";
  return (
    <span className="session-badge temp" title="Anonymous session — it self-destructs when the timer runs out. Sign in to save sessions.">
      ○ {label}
    </span>
  );
}

/** Coarse "time left" like "expires in 23h" / "expires in 45m". */
function formatLeft(ms: number): string {
  if (ms <= 0) return "expiring";
  const mins = Math.round(ms / 60_000);
  if (mins >= 60) return `expires in ${Math.round(mins / 60)}h`;
  return `expires in ${Math.max(1, mins)}m`;
}

function YourName({ name, onChange }: { name: string; onChange: (n: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  if (editing) {
    return (
      <input
        className="name-input"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => (setEditing(false), draft.trim() && onChange(draft.trim()))}
        onKeyDown={(e) => e.key === "Enter" && (setEditing(false), draft.trim() && onChange(draft.trim()))}
      />
    );
  }
  return (
    <button className="ghost you-name" onClick={() => (setDraft(name), setEditing(true))}>
      You: <strong>{name}</strong> ✎
    </button>
  );
}
