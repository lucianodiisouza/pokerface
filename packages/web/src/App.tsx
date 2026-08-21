import { useEffect, useMemo, useState } from "react";
import type { RoomState } from "@pokerface/shared";
import { useRoom } from "./useRoom";

const NAME_KEY = "pokerface:name";

function randomRoomId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function App() {
  const [roomId, setRoomId] = useState(() => location.pathname.slice(1));
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");

  // Keep component state in sync with browser back/forward.
  useEffect(() => {
    const onPop = () => setRoomId(location.pathname.slice(1));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const goToRoom = (id: string) => {
    history.pushState(null, "", `/${id}`);
    setRoomId(id);
  };

  const saveName = (n: string) => {
    setName(n);
    localStorage.setItem(NAME_KEY, n);
  };

  if (!roomId) return <Landing name={name} onName={saveName} onCreate={() => goToRoom(randomRoomId())} />;
  if (!name.trim()) return <NamePrompt onSubmit={saveName} />;

  return <RoomView roomId={roomId} name={name} onRename={saveName} />;
}

function Landing(props: { name: string; onName: (n: string) => void; onCreate: () => void }) {
  return (
    <div className="center">
      <div className="card-panel">
        <h1>🃏 pokerface</h1>
        <p className="muted">Simple, real-time planning poker. No sign-up.</p>
        <label>
          Your name
          <input
            autoFocus
            value={props.name}
            onChange={(e) => props.onName(e.target.value)}
            placeholder="e.g. Ada"
            onKeyDown={(e) => e.key === "Enter" && props.name.trim() && props.onCreate()}
          />
        </label>
        <button className="primary" disabled={!props.name.trim()} onClick={props.onCreate}>
          Create a room
        </button>
      </div>
    </div>
  );
}

function NamePrompt(props: { onSubmit: (n: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <div className="center">
      <div className="card-panel">
        <h1>Join room</h1>
        <p className="muted">Pick a name to join.</p>
        <label>
          Your name
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. Ada"
            onKeyDown={(e) => e.key === "Enter" && value.trim() && props.onSubmit(value)}
          />
        </label>
        <button className="primary" disabled={!value.trim()} onClick={() => props.onSubmit(value)}>
          Join
        </button>
      </div>
    </div>
  );
}

function RoomView(props: { roomId: string; name: string; onRename: (n: string) => void }) {
  const { status, room, youId, vote, reveal, reset, rename, setTopic } = useRoom(
    props.roomId,
    props.name
  );

  const you = room?.users.find((u) => u.id === youId);

  return (
    <div className="room">
      <header>
        <div className="brand" onClick={() => (history.pushState(null, "", "/"), location.reload())}>
          🃏 pokerface
        </div>
        <TopicBar topic={room?.topic ?? ""} onChange={setTopic} />
        <div className="header-right">
          <ShareButton />
          <span className={`status status-${status}`}>
            {status === "open" ? "● live" : status === "connecting" ? "○ connecting" : "○ offline"}
          </span>
        </div>
      </header>

      <main>
        {room ? (
          <Table room={room} youId={youId} onReveal={reveal} onReset={reset} />
        ) : (
          <p className="muted center-text">Connecting to room…</p>
        )}
      </main>

      <footer>
        <Deck
          deck={room?.deck ?? []}
          selected={you?.vote ?? null}
          disabled={!room || room.revealed}
          onPick={vote}
        />
        <YourName
          name={props.name}
          onChange={(n) => {
            props.onRename(n);
            rename(n);
          }}
        />
      </footer>
    </div>
  );
}

function TopicBar(props: { topic: string; onChange: (t: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.topic);
  useEffect(() => setDraft(props.topic), [props.topic]);

  if (editing) {
    return (
      <input
        className="topic-input"
        autoFocus
        value={draft}
        placeholder="What are we estimating?"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => (setEditing(false), props.onChange(draft))}
        onKeyDown={(e) => {
          if (e.key === "Enter") (setEditing(false), props.onChange(draft));
          if (e.key === "Escape") setEditing(false);
        }}
      />
    );
  }
  return (
    <button className="topic" onClick={() => setEditing(true)} title="Click to edit the topic">
      {props.topic || "Click to set a topic…"}
    </button>
  );
}

function ShareButton() {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="ghost"
      onClick={async () => {
        await navigator.clipboard.writeText(location.href);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "Copied!" : "Invite"}
    </button>
  );
}

function Table(props: {
  room: RoomState;
  youId: string | null;
  onReveal: () => void;
  onReset: () => void;
}) {
  const { room } = props;
  const everyoneVoted = room.users.length > 0 && room.users.every((u) => u.hasVoted);

  return (
    <div className="table-wrap">
      <ul className="seats">
        {room.users.map((u) => (
          <li key={u.id} className={`seat ${u.id === props.youId ? "you" : ""}`}>
            <div className={`chip ${room.revealed ? "revealed" : u.hasVoted ? "voted" : ""}`}>
              {room.revealed ? u.vote ?? "–" : u.hasVoted ? "✓" : ""}
            </div>
            <span className="seat-name">{u.name}</span>
          </li>
        ))}
      </ul>

      <div className="table-center">
        {room.revealed ? (
          <button className="primary" onClick={props.onReset}>
            New round
          </button>
        ) : (
          <button className="primary" onClick={props.onReveal} disabled={room.users.every((u) => !u.hasVoted)}>
            {everyoneVoted ? "Reveal cards" : "Reveal cards"}
          </button>
        )}
      </div>

      {room.revealed && <Results room={room} />}
    </div>
  );
}

function Results({ room }: { room: RoomState }) {
  const stats = useMemo(() => {
    const nums = room.users
      .map((u) => u.vote)
      .filter((v): v is string => v != null && /^-?\d+(\.\d+)?$/.test(v))
      .map(Number);
    const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;

    const counts = new Map<string, number>();
    for (const u of room.users) if (u.vote != null) counts.set(u.vote, (counts.get(u.vote) ?? 0) + 1);
    const distribution = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const agreement = distribution.length === 1 && room.users.length > 1;

    return { avg, distribution, agreement };
  }, [room]);

  return (
    <div className="results">
      {stats.avg != null && (
        <div className="stat">
          <span className="stat-label">Average</span>
          <span className="stat-value">{stats.avg.toFixed(1)}</span>
        </div>
      )}
      <div className="distribution">
        {stats.distribution.map(([value, count]) => (
          <div key={value} className="dist-item">
            <span className="dist-card">{value}</span>
            <span className="dist-count">{count} vote{count > 1 ? "s" : ""}</span>
          </div>
        ))}
      </div>
      {stats.agreement && <div className="agreement">🎉 Consensus!</div>}
    </div>
  );
}

function Deck(props: {
  deck: string[];
  selected: string | null;
  disabled: boolean;
  onPick: (v: string) => void;
}) {
  return (
    <div className={`deck ${props.disabled ? "disabled" : ""}`}>
      {props.deck.map((value) => (
        <button
          key={value}
          className={`playing-card ${props.selected === value ? "selected" : ""}`}
          disabled={props.disabled}
          onClick={() => props.onPick(value)}
        >
          {value}
        </button>
      ))}
    </div>
  );
}

function YourName(props: { name: string; onChange: (n: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.name);
  if (editing) {
    return (
      <input
        className="name-input"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => (setEditing(false), draft.trim() && props.onChange(draft))}
        onKeyDown={(e) => e.key === "Enter" && (setEditing(false), draft.trim() && props.onChange(draft))}
      />
    );
  }
  return (
    <button className="ghost you-name" onClick={() => (setDraft(props.name), setEditing(true))}>
      You: <strong>{props.name}</strong> ✎
    </button>
  );
}
