import type { AuthUser, CardValue, RecordedVote, Round } from "@pokerface/shared";

const TOKEN_KEY = "pokerface:token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}
export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/**
 * Base URL of the backend HTTP API. Derived from VITE_WS_URL (the WebSocket
 * URL) when set for a split deployment, else the same origin.
 */
export function apiBase(): string {
  const explicit = import.meta.env.VITE_API_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  const ws = import.meta.env.VITE_WS_URL;
  if (ws) return ws.replace(/^ws/, "http").replace(/\/ws$/, "");
  return "";
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;

  const res = await fetch(apiBase() + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error((data as { error?: string })?.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface RoomSummary {
  id: string;
  name: string;
  createdAt: number;
  roundCount: number;
  finishedCount: number;
}

export interface RoomDetail {
  room: { id: string; name: string; deck: CardValue[]; ephemeral: boolean; expiresAt: number | null };
  rounds: Round[];
  history: Record<string, RecordedVote[]>;
}

export const api = {
  register: (email: string, password: string) =>
    req<{ user: AuthUser; token: string }>("POST", "/api/auth/register", { email, password }),
  login: (email: string, password: string) =>
    req<{ user: AuthUser; token: string }>("POST", "/api/auth/login", { email, password }),
  me: () => req<{ user: AuthUser }>("GET", "/api/auth/me"),
  setDefaultDeck: (deck: CardValue[]) => req<{ user: AuthUser }>("PATCH", "/api/me/deck", { deck }),
  createRoom: (input: { name: string; links: string; deck?: CardValue[] }) =>
    req<{ id: string }>("POST", "/api/rooms", input),
  myRooms: () => req<{ rooms: RoomSummary[] }>("GET", "/api/rooms"),
  roomDetail: (id: string) => req<RoomDetail>("GET", `/api/rooms/${id}`),
  deleteRoom: (id: string) => req<{ ok: true }>("DELETE", `/api/rooms/${id}`),
};
