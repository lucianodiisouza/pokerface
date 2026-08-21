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
import { createRoom, roomStore, roomsForOwner, type LiveRoom } from "./store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const WEB_DIST = join(__dirname, "../../web/dist");

// ---------------------------------------------------------------------------
// HTTP: REST API + static file serving
// ---------------------------------------------------------------------------

function cors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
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
    const { email, password } = await readBody(req);
    const user = await registerUser(String(email ?? ""), String(password ?? ""));
    return sendJson(res, 201, { user, token: signToken(user.id) });
  }
  if (path === "/api/auth/login" && method === "POST") {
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
    const history: Record<string, unknown> = {};
    for (const r of state.rounds) {
      if (r.status === "finished") history[r.id] = room.roundVotes(r.id);
    }
    return sendJson(res, 200, {
      room: { id: state.id, name: state.name, deck: state.deck, ephemeral: state.ephemeral, expiresAt: state.expiresAt },
      rounds: state.rounds,
      history,
    });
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

const httpServer = createServer(async (req, res) => {
  const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);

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
    res.writeHead(200, { "content-type": MIME[extname(filePath)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(500).end("Internal error");
  }
});

// ---------------------------------------------------------------------------
// WebSocket: live rooms
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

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

wss.on("connection", (ws) => {
  (ws as WebSocket & { isAlive: boolean }).isAlive = true;
  ws.on("pong", () => ((ws as WebSocket & { isAlive: boolean }).isAlive = true));

  ws.on("message", (data) => {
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
    let extra: ServerMessage | undefined;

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
          const finishedId = room.toState(connId).activeRoundId;
          room.finishRound(msg.estimate);
          // Push the just-finished round's votes so open clients fill history.
          if (finishedId) extra = { type: "roundHistory", roundId: finishedId, votes: room.roundVotes(finishedId) };
        }
        break;
      case "activateRound":
        if (isFacilitator) room.activateRound(msg.roundId);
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
      default:
        return;
    }
    broadcast(room, extra);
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
