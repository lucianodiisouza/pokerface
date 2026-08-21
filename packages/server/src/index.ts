import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, normalize, extname } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { nanoid } from "nanoid";
import type { ClientMessage, ServerMessage } from "@pokerface/shared";
import { DECKS, TIMER_OPTIONS } from "@pokerface/shared";
import { purgeExpiredRooms } from "./db.js";
import {
  registerUser,
  loginUser,
  getUser,
  setDefaultDeck,
  signToken,
  userIdFromRequest,
  verifyToken,
} from "./auth.js";
import { createRoom, deleteOwnedRoom, roomStore, roomsForOwner, type LiveRoom } from "./store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const WEB_DIST = join(__dirname, "../../web/dist");

// ---------------------------------------------------------------------------
// HTTP: REST API + static file serving
// ---------------------------------------------------------------------------

// Optional origin allowlist. When ALLOWED_ORIGINS is set (comma-separated),
// only those origins may call the API or open a socket; otherwise any origin is
// reflected (permissive default, so existing all-in-one deploys keep working).
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function originAllowed(origin: string | undefined): boolean {
  if (!ALLOWED_ORIGINS.length) return true;
  return !!origin && ALLOWED_ORIGINS.includes(origin);
}

function cors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (origin && originAllowed(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

// Lightweight in-memory fixed-window rate limiter, keyed by "bucket:ip".
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function clientIp(req: IncomingMessage): string {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff) return xff.split(",")[0].trim();
  return req.socket.remoteAddress ?? "unknown";
}

/** Returns true if this key is still within `limit` hits per `windowMs`. */
function rateOk(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const rec = rateBuckets.get(key);
  if (!rec || rec.resetAt < now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    if (rateBuckets.size > 20_000) {
      for (const [k, v] of rateBuckets) if (v.resetAt < now) rateBuckets.delete(k);
    }
    return true;
  }
  rec.count += 1;
  return rec.count <= limit;
}

// Attackers get one shared budget across register+login; room creation is
// separately capped so anonymous room spam can't fill the database.
const authRateOk = (req: IncomingMessage) => rateOk(`auth:${clientIp(req)}`, 20, 15 * 60 * 1000);
const roomRateOk = (req: IncomingMessage) => rateOk(`room:${clientIp(req)}`, 40, 60 * 60 * 1000);

/** Baseline hardening headers applied to every response. */
function securityHeaders(res: ServerResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(data);
}

async function readBody<T = any>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error("Payload too large");
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : ({} as T);
}

async function handleApi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const method = req.method ?? "GET";

  // --- Auth ---
  if (path === "/api/auth/register" && method === "POST") {
    if (!authRateOk(req)) return sendJson(res, 429, { error: "Too many attempts. Try again later." });
    const { email, password } = await readBody(req);
    const user = await registerUser(String(email ?? ""), String(password ?? ""));
    return sendJson(res, 201, { user, token: signToken(user.id) });
  }
  if (path === "/api/auth/login" && method === "POST") {
    if (!authRateOk(req)) return sendJson(res, 429, { error: "Too many attempts. Try again later." });
    const { email, password } = await readBody(req);
    const user = await loginUser(String(email ?? ""), String(password ?? ""));
    return sendJson(res, 200, { user, token: signToken(user.id) });
  }
  if (path === "/api/auth/me" && method === "GET") {
    const uid = userIdFromRequest(req);
    const user = uid ? getUser(uid) : null;
    if (!user) return sendJson(res, 401, { error: "Not signed in" });
    return sendJson(res, 200, { user });
  }
  if (path === "/api/me/deck" && method === "PATCH") {
    const uid = userIdFromRequest(req);
    if (!uid) return sendJson(res, 401, { error: "Not signed in" });
    const { deck } = await readBody(req);
    if (!Array.isArray(deck) || !deck.length) return sendJson(res, 400, { error: "Invalid deck" });
    return sendJson(res, 200, { user: setDefaultDeck(uid, deck.map(String)) });
  }

  // --- Rooms ---
  if (path === "/api/rooms" && method === "POST") {
    if (!roomRateOk(req)) return sendJson(res, 429, { error: "Too many sessions created. Try again later." });
    const uid = userIdFromRequest(req);
    const owner = uid ? getUser(uid) : null;
    const { name, links, deck } = await readBody(req);
    const chosenDeck = Array.isArray(deck) && deck.length ? deck.map(String) : owner?.defaultDeck ?? DECKS.fibonacci;
    const id = createRoom({
      name: String(name ?? ""),
      ownerId: owner?.id ?? null,
      deck: chosenDeck,
      linksText: String(links ?? ""),
    });
    return sendJson(res, 201, { id });
  }
  if (path === "/api/rooms" && method === "GET") {
    const uid = userIdFromRequest(req);
    if (!uid) return sendJson(res, 401, { error: "Not signed in" });
    return sendJson(res, 200, { rooms: roomsForOwner(uid) });
  }
  const roomMatch = path.match(/^\/api\/rooms\/([A-Za-z0-9_-]+)$/);
  if (roomMatch && method === "GET") {
    const room = roomStore.get(roomMatch[1]);
    if (!room) return sendJson(res, 404, { error: "Room not found or expired" });
    const state = room.toState("");
    // Recorded per-person votes are public for anonymous rooms but private to
    // the signed-in owner of an owned room. Everyone still gets round
    // titles/statuses/estimates so they can join and follow the session.
    const uid = userIdFromRequest(req);
    const canSeeHistory = room.ephemeral || (uid != null && uid === room.ownerId);
    const history: Record<string, unknown> = {};
    if (canSeeHistory) {
      for (const r of state.rounds) {
        if (r.status === "finished") history[r.id] = room.roundVotes(r.id);
      }
    }
    return sendJson(res, 200, {
      room: { id: state.id, name: state.name, deck: state.deck, ephemeral: state.ephemeral, expiresAt: state.expiresAt },
      rounds: state.rounds,
      history,
    });
  }
  if (roomMatch && method === "DELETE") {
    const uid = userIdFromRequest(req);
    if (!uid) return sendJson(res, 401, { error: "Not signed in" });
    const roomId = roomMatch[1];
    if (!deleteOwnedRoom(roomId, uid)) return sendJson(res, 404, { error: "Room not found" });
    // Evict any live copy and disconnect its participants.
    const live = roomStore.evict(roomId);
    if (live) {
      const sockets = roomSockets.get(roomId);
      if (sockets) {
        for (const ws of sockets) {
          send(ws, { type: "error", message: "This session was deleted by its owner." });
          conns.delete(ws);
          ws.close();
        }
        roomSockets.delete(roomId);
      }
    }
    return sendJson(res, 200, { ok: true });
  }

  sendJson(res, 404, { error: "Not found" });
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".png": "image/png",
};

// Self-host CSP: the app is same-origin (script/style/socket all 'self').
// In the split deploy the frontend is served by Vercel, which sets its own CSP.
const HTML_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; connect-src 'self' ws: wss:; font-src 'self'; " +
  "base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

const httpServer = createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  securityHeaders(res);

  if (req.method === "OPTIONS") {
    cors(req, res);
    res.writeHead(204).end();
    return;
  }
  if (urlPath === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    return;
  }
  if (urlPath.startsWith("/api/")) {
    cors(req, res);
    try {
      await handleApi(req, res, urlPath);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "Bad request" });
    }
    return;
  }

  // Static web app (all-in-one self-host); SPA fallback to index.html.
  try {
    let filePath = normalize(join(WEB_DIST, urlPath));
    if (!filePath.startsWith(WEB_DIST)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    let info = await stat(filePath).catch(() => null);
    if (!info || info.isDirectory()) {
      filePath = join(WEB_DIST, "index.html");
      info = await stat(filePath).catch(() => null);
    }
    if (!info) {
      res.writeHead(404).end("Not found. Did you run `pnpm build`?");
      return;
    }
    const body = await readFile(filePath);
    const contentType = MIME[extname(filePath)] ?? "application/octet-stream";
    if (contentType.startsWith("text/html")) res.setHeader("Content-Security-Policy", HTML_CSP);
    res.writeHead(200, { "content-type": contentType });
    res.end(body);
  } catch {
    res.writeHead(500).end("Internal error");
  }
});

// ---------------------------------------------------------------------------
// WebSocket: live rooms
// ---------------------------------------------------------------------------

// Cap frame size: the largest legit message is an ~20 KB "addRounds" paste.
const wss = new WebSocketServer({ server: httpServer, path: "/ws", maxPayload: 64 * 1024 });

// Per-socket message rate limit (sliding 1s window) to blunt flooding.
const WS_MSG_LIMIT = 25;
const wsRate = new WeakMap<WebSocket, { count: number; windowStart: number }>();
function wsMsgOk(ws: WebSocket): boolean {
  const now = Date.now();
  let rec = wsRate.get(ws);
  if (!rec || now - rec.windowStart > 1000) {
    rec = { count: 0, windowStart: now };
    wsRate.set(ws, rec);
  }
  rec.count += 1;
  return rec.count <= WS_MSG_LIMIT;
}

interface Conn {
  connId: string;
  room: LiveRoom;
}
const conns = new WeakMap<WebSocket, Conn>();
const roomSockets = new Map<string, Set<WebSocket>>();

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room: LiveRoom, extra?: ServerMessage): void {
  const sockets = roomSockets.get(room.id);
  if (!sockets) return;
  for (const ws of sockets) {
    const conn = conns.get(ws);
    if (!conn) continue;
    send(ws, { type: "state", youId: conn.connId, room: room.toState(conn.connId) });
    if (extra) send(ws, extra);
  }
}

function leave(ws: WebSocket): void {
  const conn = conns.get(ws);
  if (!conn) return;
  conns.delete(ws);
  roomSockets.get(conn.room.id)?.delete(ws);
  const promoted = conn.room.removeParticipant(conn.connId);
  if (conn.room.isEmpty) {
    roomSockets.delete(conn.room.id);
    roomStore.drop(conn.room);
  } else {
    broadcast(conn.room, promoted ? { type: "notice", message: "The facilitator left — a new facilitator was picked." } : undefined);
  }
}

wss.on("connection", (ws, req) => {
  // Reject cross-origin sockets when an allowlist is configured (anti-CSWSH).
  if (!originAllowed(req.headers.origin)) {
    ws.close(1008, "Origin not allowed");
    return;
  }
  (ws as WebSocket & { isAlive: boolean }).isAlive = true;
  ws.on("pong", () => ((ws as WebSocket & { isAlive: boolean }).isAlive = true));

  ws.on("message", (data) => {
    if (!wsMsgOk(ws)) return; // Silently drop floods.
    let msg: ClientMessage;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (msg.type === "join") {
      leave(ws);
      const room = roomStore.get(String(msg.roomId));
      if (!room) return send(ws, { type: "error", message: "Room not found or expired." });
      const connId = nanoid();
      // A joiner may carry a bearer token so the owner is recognized as facilitator.
      const userId = verifyToken(msg.token);
      room.addParticipant(connId, msg.name, userId);
      conns.set(ws, { connId, room });
      let sockets = roomSockets.get(room.id);
      if (!sockets) roomSockets.set(room.id, (sockets = new Set()));
      sockets.add(ws);
      broadcast(room);
      return;
    }

    const conn = conns.get(ws);
    if (!conn) return;
    const { room, connId } = conn;
    const isFacilitator = room.isFacilitator(connId);
    let finishedRoundId: string | null = null;

    switch (msg.type) {
      case "vote":
        room.vote(connId, msg.value);
        break;
      case "rename":
        room.rename(connId, msg.name);
        break;
      // --- Facilitator-only actions ---
      case "reveal":
        if (isFacilitator) room.reveal();
        break;
      case "reset":
        if (isFacilitator) room.reset();
        break;
      case "finishRound":
        if (isFacilitator) {
          finishedRoundId = room.toState(connId).activeRoundId;
          room.finishRound(msg.estimate);
        }
        break;
      case "activateRound":
        if (isFacilitator) room.activateRound(msg.roundId);
        break;
      case "skipRound":
        if (isFacilitator) room.skipRound();
        break;
      case "addRounds":
        if (isFacilitator) room.addRounds(msg.text);
        break;
      case "setDeck":
        if (isFacilitator) room.setDeck(msg.deck.map(String));
        break;
      case "startTimer":
        if (isFacilitator && (TIMER_OPTIONS as readonly number[]).includes(msg.seconds)) {
          room.startTimer(msg.seconds, () => broadcast(room));
        }
        break;
      case "cancelTimer":
        if (isFacilitator) room.stopTimer();
        break;
      case "passFacilitator":
        if (isFacilitator) room.passFacilitator(connId, String(msg.targetId));
        break;
      default:
        return;
    }
    broadcast(room);

    // Push the just-finished round's recorded votes, but only to clients allowed
    // to see history (owner-only for owned rooms; everyone for anonymous rooms).
    if (finishedRoundId) {
      const historyMsg: ServerMessage = {
        type: "roundHistory",
        roundId: finishedRoundId,
        votes: room.roundVotes(finishedRoundId),
      };
      for (const sock of roomSockets.get(room.id) ?? []) {
        const c = conns.get(sock);
        if (c && room.canSeeHistory(c.connId)) send(sock, historyMsg);
      }
    }
  });

  ws.on("close", () => leave(ws));
  ws.on("error", () => leave(ws));
});

// Heartbeat to drop dead sockets.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    const alive = ws as WebSocket & { isAlive: boolean };
    if (!alive.isAlive) {
      ws.terminate();
      continue;
    }
    alive.isAlive = false;
    ws.ping();
  }
}, 30_000);
wss.on("close", () => clearInterval(heartbeat));

// Purge expired ephemeral rooms hourly (and once at boot).
purgeExpiredRooms();
const purge = setInterval(purgeExpiredRooms, 60 * 60 * 1000);

httpServer.listen(PORT, () => {
  console.log(`pokerface listening on http://localhost:${PORT}`);
});

process.on("SIGTERM", () => {
  clearInterval(heartbeat);
  clearInterval(purge);
  httpServer.close(() => process.exit(0));
});
