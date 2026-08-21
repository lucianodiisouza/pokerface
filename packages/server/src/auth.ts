import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { nanoid } from "nanoid";
import type { AuthUser, CardValue } from "@pokerface/shared";
import { DEFAULT_DECK } from "@pokerface/shared";
import { db } from "./db.js";

const TOKEN_TTL = "30d";

// Optional signup allowlist. When ALLOWED_SIGNUP_DOMAINS is set (comma-separated,
// e.g. "acme.com,acme.io"), only those email domains may register — handy for
// keeping a shared instance to your own team. Unset, anyone can register.
const SIGNUP_DOMAINS = (process.env.ALLOWED_SIGNUP_DOMAINS ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

// A stable secret keeps sessions valid across restarts; set JWT_SECRET in prod.
const SECRET = process.env.JWT_SECRET ?? randomBytes(32).toString("hex");
if (!process.env.JWT_SECRET) {
  console.warn("[auth] JWT_SECRET not set — using an ephemeral secret; sessions reset on restart.");
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  default_deck: string | null;
  created_at: number;
}

// `default_deck` was added after the first release; tolerate older DBs.
try {
  db.exec("ALTER TABLE users ADD COLUMN default_deck TEXT");
} catch {
  /* column already exists */
}

function toAuthUser(row: UserRow): AuthUser {
  let defaultDeck: CardValue[] = DEFAULT_DECK;
  if (row.default_deck) {
    try {
      defaultDeck = JSON.parse(row.default_deck);
    } catch {
      /* fall back to default */
    }
  }
  return { id: row.id, email: row.email, defaultDeck };
}

export async function registerUser(email: string, password: string): Promise<AuthUser> {
  const normalized = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) throw new Error("Invalid email");
  if (password.length < 8) throw new Error("Password must be at least 8 characters");
  if (SIGNUP_DOMAINS.length && !SIGNUP_DOMAINS.includes(normalized.split("@")[1])) {
    throw new Error("Sign-ups are restricted to approved email domains.");
  }

  const exists = db.prepare("SELECT 1 FROM users WHERE email = ?").get(normalized);
  if (exists) throw new Error("An account with that email already exists");

  const row: UserRow = {
    id: nanoid(),
    email: normalized,
    password_hash: await bcrypt.hash(password, 10),
    default_deck: null,
    created_at: Date.now(),
  };
  db.prepare(
    "INSERT INTO users (id, email, password_hash, default_deck, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(row.id, row.email, row.password_hash, row.default_deck, row.created_at);
  return toAuthUser(row);
}

export async function loginUser(email: string, password: string): Promise<AuthUser> {
  const row = db
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  if (!row || !(await bcrypt.compare(password, row.password_hash))) {
    throw new Error("Invalid email or password");
  }
  return toAuthUser(row);
}

export function getUser(id: string): AuthUser | null {
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
  return row ? toAuthUser(row) : null;
}

export function setDefaultDeck(id: string, deck: CardValue[]): AuthUser | null {
  db.prepare("UPDATE users SET default_deck = ? WHERE id = ?").run(JSON.stringify(deck), id);
  return getUser(id);
}

export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, SECRET, { expiresIn: TOKEN_TTL });
}

/** Verify a bearer token and return its user id, or null. */
export function verifyToken(token: string | undefined | null): string | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, SECRET) as { sub?: string };
    return payload.sub ?? null;
  } catch {
    return null;
  }
}

/** Read a bearer token from an `Authorization: Bearer <token>` header. */
export function userIdFromRequest(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  return verifyToken(header.slice(7));
}
