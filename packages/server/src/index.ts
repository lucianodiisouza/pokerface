import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, normalize, extname } from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import type { ClientMessage, ServerMessage } from "@pokerface/shared";
import { Room, RoomStore } from "./rooms.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const WEB_DIST = join(__dirname, "../../web/dist");

const store = new RoomStore();

/** Per-connection state. */
interface Conn {
  room: Room;
  userId: string;
}
const conns = new WeakMap<WebSocket, Conn>();
/** Sockets grouped by room id, for broadcasting. */
const roomSockets = new Map<string, Set<WebSocket>>();

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".png": "image/png",
};

// --- Static file server (serves the built web app; SPA fallback to index.html) ---
const httpServer = createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
    if (urlPath === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      return;
    }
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

// --- WebSocket layer ---
const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function broadcast(room: Room): void {
  const sockets = roomSockets.get(room.id);
  if (!sockets) return;
  const state = room.toState();
  for (const ws of sockets) {
    const conn = conns.get(ws);
    if (conn) send(ws, { type: "state", youId: conn.userId, room: state });
  }
}

function leave(ws: WebSocket): void {
  const conn = conns.get(ws);
  if (!conn) return;
  conns.delete(ws);
  roomSockets.get(conn.room.id)?.delete(ws);
  conn.room.removeMember(conn.userId);
  if (conn.room.isEmpty) {
    roomSockets.delete(conn.room.id);
    store.cleanup(conn.room);
  } else {
    broadcast(conn.room);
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

    // The first message must be a join.
    if (msg.type === "join") {
      leave(ws); // in case of re-join on the same socket
      const roomId = String(msg.roomId).slice(0, 64);
      const room = store.get(roomId);
      const userId = room.addMember(msg.name);
      conns.set(ws, { room, userId });
      let sockets = roomSockets.get(roomId);
      if (!sockets) roomSockets.set(roomId, (sockets = new Set()));
      sockets.add(ws);
      broadcast(room);
      return;
    }

    const conn = conns.get(ws);
    if (!conn) return;
    const { room, userId } = conn;

    switch (msg.type) {
      case "vote":
        room.vote(userId, msg.value);
        break;
      case "reveal":
        room.reveal();
        break;
      case "reset":
        room.reset();
        break;
      case "rename":
        room.rename(userId, msg.name);
        break;
      case "setTopic":
        room.setTopic(msg.topic);
        break;
      default:
        return;
    }
    broadcast(room);
  });

  ws.on("close", () => leave(ws));
  ws.on("error", () => leave(ws));
});

// Drop connections that stopped responding to pings.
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

httpServer.listen(PORT, () => {
  console.log(`pokerface listening on http://localhost:${PORT}`);
});
