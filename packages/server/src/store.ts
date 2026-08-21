import { nanoid } from "nanoid";
import {
  DEFAULT_DECK,
  type CardValue,
  type RecordedVote,
  type Round,
  type RoomState,
  type User,
} from "@pokerface/shared";
import { db } from "./db.js";
import { parseRounds } from "./links.js";

const EPHEMERAL_TTL_MS = 24 * 60 * 60 * 1000;

// Guardrails so untrusted WebSocket input can't bloat memory or the DB.
const MAX_NAME_LEN = 60;
const MAX_DECK_CARDS = 24;
const MAX_CARD_LEN = 8;
const MAX_ROUNDS_TEXT_LEN = 20_000;

function cleanName(name: string): string {
  return name.trim().slice(0, MAX_NAME_LEN) || "Anonymous";
}

interface RoomRow {
  id: string;
  name: string;
  owner_id: string | null;
  deck: string;
  created_at: number;
  expires_at: number | null;
}

interface RoundRow {
  id: string;
  room_id: string;
  order_index: number;
  title: string;
  url: string | null;
  status: string;
  estimate: string | null;
  created_at: number;
  finished_at: number | null;
}

function roundFromRow(r: RoundRow): Round {
  return {
    id: r.id,
    orderIndex: r.order_index,
    title: r.title,
    url: r.url,
    status: r.status as Round["status"],
    estimate: r.estimate,
  };
}

// ---- Persistent room creation ----

export interface CreateRoomInput {
  name: string;
  ownerId: string | null;
  deck: CardValue[];
  linksText: string;
}

export function createRoom(input: CreateRoomInput): string {
  const id = nanoid(10);
  const now = Date.now();
  const ephemeral = input.ownerId === null;
  const parsed = parseRounds(input.linksText);

  const insertRoom = db.prepare(
    "INSERT INTO rooms (id, name, owner_id, deck, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
  );
  const insertRound = db.prepare(
    "INSERT INTO rounds (id, room_id, order_index, title, url, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );

  db.transaction(() => {
    insertRoom.run(
      id,
      input.name.trim() || "Planning session",
      input.ownerId,
      JSON.stringify(input.deck.length ? input.deck : DEFAULT_DECK),
      now,
      ephemeral ? now + EPHEMERAL_TTL_MS : null
    );
    parsed.forEach((r, i) => {
      // The first round starts active so the session is ready to run.
      insertRound.run(nanoid(), id, i, r.title, r.url, i === 0 ? "active" : "pending", now);
    });
  })();

  return id;
}

/** Rooms owned by a user, newest first, with lightweight round counts. */
export function roomsForOwner(ownerId: string): {
  id: string;
  name: string;
  createdAt: number;
  roundCount: number;
  finishedCount: number;
}[] {
  const rows = db
    .prepare(
      `SELECT r.id, r.name, r.created_at AS createdAt,
              COUNT(rd.id) AS roundCount,
              SUM(CASE WHEN rd.status = 'finished' THEN 1 ELSE 0 END) AS finishedCount
       FROM rooms r LEFT JOIN rounds rd ON rd.room_id = r.id
       WHERE r.owner_id = ?
       GROUP BY r.id ORDER BY r.created_at DESC`
    )
    .all(ownerId) as {
    id: string;
    name: string;
    createdAt: number;
    roundCount: number;
    finishedCount: number | null;
  }[];
  return rows.map((r) => ({ ...r, finishedCount: r.finishedCount ?? 0 }));
}

/**
 * Delete a room owned by `ownerId` (its rounds and votes cascade). Returns true
 * if a matching owned room existed and was removed. Scoping the DELETE by
 * owner_id means a non-owner can never delete someone else's room.
 */
export function deleteOwnedRoom(id: string, ownerId: string): boolean {
  const info = db.prepare("DELETE FROM rooms WHERE id = ? AND owner_id = ?").run(id, ownerId);
  return info.changes > 0;
}

// ---- Live, in-memory room layer ----

interface Participant {
  connId: string;
  name: string;
  userId: string | null;
  joinedAt: number;
}

export class LiveRoom {
  id: string;
  name: string;
  deck: CardValue[];
  ownerId: string | null;
  expiresAt: number | null;

  participants = new Map<string, Participant>();
  /** Live votes for the active round, keyed by connection id. */
  votes = new Map<string, CardValue>();
  revealed = false;
  /** For ephemeral rooms: the connection currently running the session. */
  managerConnId: string | null = null;
  timerEndsAt: number | null = null;
  timerHandle: ReturnType<typeof setTimeout> | null = null;

  constructor(row: RoomRow) {
    this.id = row.id;
    this.name = row.name;
    this.ownerId = row.owner_id;
    this.expiresAt = row.expires_at;
    try {
      this.deck = JSON.parse(row.deck);
    } catch {
      this.deck = DEFAULT_DECK;
    }
  }

  get ephemeral(): boolean {
    return this.ownerId === null;
  }

  private rounds(): RoundRow[] {
    return db
      .prepare("SELECT * FROM rounds WHERE room_id = ? ORDER BY order_index")
      .all(this.id) as RoundRow[];
  }

  private activeRound(): RoundRow | undefined {
    return this.rounds().find((r) => r.status === "active");
  }

  isFacilitator(connId: string): boolean {
    const p = this.participants.get(connId);
    if (!p) return false;
    // The signed-in owner of an owned room can always facilitate it.
    if (this.ownerId && p.userId === this.ownerId) return true;
    // Otherwise the "manager" connection facilitates: the first arrival in an
    // ephemeral room, or a participant the current facilitator handed off to.
    return connId === this.managerConnId;
  }

  /**
   * Hand facilitation to another present participant. In an ephemeral room this
   * transfers the role; in an owned room the owner keeps it and the target
   * becomes an additional co-facilitator. Returns true if it took effect.
   */
  passFacilitator(fromConnId: string, targetConnId: string): boolean {
    if (!this.isFacilitator(fromConnId)) return false;
    if (fromConnId === targetConnId) return false;
    if (!this.participants.has(targetConnId)) return false;
    this.managerConnId = targetConnId;
    return true;
  }

  /**
   * May this connection see recorded per-person vote history? Anonymous rooms
   * are public; an owned room's history is private to its signed-in owner.
   */
  canSeeHistory(connId: string): boolean {
    if (this.ephemeral) return true;
    return this.participants.get(connId)?.userId === this.ownerId;
  }

  addParticipant(connId: string, name: string, userId: string | null): void {
    this.participants.set(connId, { connId, name: cleanName(name), userId, joinedAt: Date.now() });
    // First arrival in an ephemeral room becomes the facilitator.
    if (this.ephemeral && this.managerConnId === null) this.managerConnId = connId;
  }

  /** Remove a participant. Returns true if the facilitator role was reassigned. */
  removeParticipant(connId: string): boolean {
    this.participants.delete(connId);
    this.votes.delete(connId);
    if (connId === this.managerConnId) {
      if (this.ephemeral) {
        // Promote the longest-connected remaining participant.
        const next = [...this.participants.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
        this.managerConnId = next?.connId ?? null;
        return next != null;
      }
      // Owned room: a delegated co-facilitator left, so revert to owner-only.
      this.managerConnId = null;
    }
    return false;
  }

  rename(connId: string, name: string): void {
    const p = this.participants.get(connId);
    if (p) p.name = cleanName(name);
  }

  vote(connId: string, value: CardValue | null): void {
    if (this.revealed || !this.activeRound()) return;
    // Ignore votes that aren't a card in the current deck (integrity guard).
    if (value !== null && !this.deck.includes(value)) return;
    if (value === null || this.votes.get(connId) === value) this.votes.delete(connId);
    else this.votes.set(connId, value);
  }

  reveal(): void {
    if (this.activeRound()) this.revealed = true;
    this.stopTimer();
  }

  reset(): void {
    this.votes.clear();
    this.revealed = false;
    this.stopTimer();
  }

  finishRound(estimate: CardValue | null): void {
    const active = this.activeRound();
    if (!active) return;
    const now = Date.now();
    const insertVote = db.prepare(
      "INSERT INTO votes (id, round_id, voter_name, value, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    db.transaction(() => {
      db.prepare("UPDATE rounds SET status = 'finished', estimate = ?, finished_at = ? WHERE id = ?").run(
        estimate,
        now,
        active.id
      );
      for (const [connId, value] of this.votes) {
        const p = this.participants.get(connId);
        insertVote.run(nanoid(), active.id, p?.name ?? "?", value, now);
      }
      // Activate the next pending round, if any.
      const next = this.rounds().find((r) => r.status === "pending");
      if (next) db.prepare("UPDATE rounds SET status = 'active' WHERE id = ?").run(next.id);
    })();
    this.reset();
  }

  activateRound(roundId: string): void {
    const target = this.rounds().find((r) => r.id === roundId);
    if (!target || target.status === "finished") return;
    db.transaction(() => {
      db.prepare("UPDATE rounds SET status = 'pending' WHERE room_id = ? AND status = 'active'").run(this.id);
      db.prepare("UPDATE rounds SET status = 'active' WHERE id = ?").run(roundId);
    })();
    this.reset();
  }

  /** Send the active round to the bottom of the queue and activate the next pending one. */
  skipRound(): void {
    const active = this.activeRound();
    if (!active) return;
    const next = db
      .prepare("SELECT id FROM rounds WHERE room_id = ? AND status = 'pending' ORDER BY order_index LIMIT 1")
      .get(this.id) as { id: string } | undefined;
    if (!next) return; // Nothing to skip to — leave it active.
    const maxOrder = (db.prepare("SELECT MAX(order_index) AS m FROM rounds WHERE room_id = ?").get(this.id) as {
      m: number | null;
    }).m ?? 0;
    db.transaction(() => {
      db.prepare("UPDATE rounds SET status = 'pending', order_index = ? WHERE id = ?").run(maxOrder + 1, active.id);
      db.prepare("UPDATE rounds SET status = 'active' WHERE id = ?").run(next.id);
    })();
    this.reset();
  }

  addRounds(text: string): void {
    const parsed = parseRounds(text.slice(0, MAX_ROUNDS_TEXT_LEN));
    if (!parsed.length) return;
    const now = Date.now();
    const max = (db.prepare("SELECT MAX(order_index) AS m FROM rounds WHERE room_id = ?").get(this.id) as {
      m: number | null;
    }).m;
    let order = (max ?? -1) + 1;
    const hasActive = this.activeRound() != null;
    const insert = db.prepare(
      "INSERT INTO rounds (id, room_id, order_index, title, url, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    db.transaction(() => {
      for (const [i, r] of parsed.entries()) {
        // If nothing is active yet, make the first added round active.
        const status = !hasActive && i === 0 ? "active" : "pending";
        insert.run(nanoid(), this.id, order++, r.title, r.url, status, now);
      }
    })();
  }

  setDeck(deck: CardValue[]): void {
    const clean = deck
      .map((v) => String(v).trim().slice(0, MAX_CARD_LEN))
      .filter(Boolean)
      .slice(0, MAX_DECK_CARDS);
    if (!clean.length) return;
    this.deck = clean;
    db.prepare("UPDATE rooms SET deck = ? WHERE id = ?").run(JSON.stringify(clean), this.id);
    this.reset(); // values differ across decks
  }

  startTimer(seconds: number, onExpire: () => void): void {
    this.stopTimer();
    this.timerEndsAt = Date.now() + seconds * 1000;
    this.timerHandle = setTimeout(() => {
      this.timerEndsAt = null;
      this.timerHandle = null;
      onExpire();
    }, seconds * 1000);
  }

  stopTimer(): void {
    if (this.timerHandle) clearTimeout(this.timerHandle);
    this.timerHandle = null;
    this.timerEndsAt = null;
  }

  roundVotes(roundId: string): RecordedVote[] {
    return (
      db.prepare("SELECT voter_name, value FROM votes WHERE round_id = ? ORDER BY rowid").all(roundId) as {
        voter_name: string;
        value: string;
      }[]
    ).map((v) => ({ name: v.voter_name, value: v.value }));
  }

  get isEmpty(): boolean {
    return this.participants.size === 0;
  }

  toState(viewerConnId: string): RoomState {
    const rounds = this.rounds().map(roundFromRow);
    const active = rounds.find((r) => r.status === "active");
    const users: User[] = [...this.participants.values()].map((p) => ({
      id: p.connId,
      name: p.name,
      hasVoted: this.votes.has(p.connId),
      // Others' votes stay hidden until reveal, but you can always see your own.
      vote: this.revealed || p.connId === viewerConnId ? this.votes.get(p.connId) ?? null : null,
      isFacilitator: this.isFacilitator(p.connId),
    }));
    return {
      id: this.id,
      name: this.name,
      deck: this.deck,
      ephemeral: this.ephemeral,
      expiresAt: this.expiresAt,
      revealed: this.revealed,
      users,
      rounds,
      activeRoundId: active?.id ?? null,
      youAreFacilitator: this.isFacilitator(viewerConnId),
      timerEndsAt: this.timerEndsAt,
    };
  }
}

// ---- Store: lazily loads live rooms from the DB ----

class RoomStore {
  private live = new Map<string, LiveRoom>();

  get(id: string): LiveRoom | null {
    let room = this.live.get(id);
    if (room) return room;
    const row = db.prepare("SELECT * FROM rooms WHERE id = ?").get(id) as RoomRow | undefined;
    if (!row) return null;
    if (row.expires_at !== null && row.expires_at < Date.now()) return null;
    room = new LiveRoom(row);
    this.live.set(id, room);
    return room;
  }

  drop(room: LiveRoom): void {
    if (room.isEmpty) {
      room.stopTimer();
      this.live.delete(room.id);
    }
  }

  /** Force a room out of the live cache (used when a room is deleted). */
  evict(id: string): LiveRoom | null {
    const room = this.live.get(id);
    if (!room) return null;
    room.stopTimer();
    this.live.delete(id);
    return room;
  }
}

export const roomStore = new RoomStore();
