import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

// SQLite lives on disk so accounts, saved rooms and history survive restarts.
// In production, point DATABASE_PATH at a mounted volume (e.g. /data/pokerface.db).
const DB_PATH = resolve(process.env.DATABASE_PATH ?? "./data/pokerface.db");
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    owner_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
    deck       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER               -- NULL = persistent, else epoch ms TTL
  );

  CREATE TABLE IF NOT EXISTS rounds (
    id          TEXT PRIMARY KEY,
    room_id     TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL,
    title       TEXT NOT NULL,
    url         TEXT,
    status      TEXT NOT NULL DEFAULT 'pending',
    estimate    TEXT,
    created_at  INTEGER NOT NULL,
    finished_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS votes (
    id         TEXT PRIMARY KEY,
    round_id   TEXT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    voter_name TEXT NOT NULL,
    value      TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_rooms_expires ON rooms(expires_at);
  CREATE INDEX IF NOT EXISTS idx_rooms_owner   ON rooms(owner_id);
  CREATE INDEX IF NOT EXISTS idx_rounds_room   ON rounds(room_id);
  CREATE INDEX IF NOT EXISTS idx_votes_round   ON votes(round_id);
`);

/** Delete expired ephemeral rooms (rounds and votes cascade). */
export function purgeExpiredRooms(): void {
  db.prepare("DELETE FROM rooms WHERE expires_at IS NOT NULL AND expires_at < ?").run(Date.now());
}
