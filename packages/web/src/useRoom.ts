import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CardValue,
  ClientMessage,
  RoomState,
  ServerMessage,
} from "@pokerface/shared";

export type ConnStatus = "connecting" | "open" | "closed";

interface UseRoom {
  status: ConnStatus;
  room: RoomState | null;
  youId: string | null;
  vote: (value: CardValue | null) => void;
  reveal: () => void;
  reset: () => void;
  rename: (name: string) => void;
  setTopic: (topic: string) => void;
}

function wsUrl(): string {
  // In a split deployment (e.g. web on Vercel, server on Railway) point the
  // client at the backend via VITE_WS_URL. Otherwise talk to the same origin,
  // which covers local dev (Vite proxy) and the all-in-one self-host setup.
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) return configured;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}

/** Connects to a room, keeps it in sync, and auto-reconnects on drop. */
export function useRoom(roomId: string, name: string): UseRoom {
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [youId, setYouId] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  // Keep the latest name in a ref so a rename doesn't force a reconnect.
  const nameRef = useRef(name);
  nameRef.current = name;

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  useEffect(() => {
    let closedByUs = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      setStatus("connecting");
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        setStatus("open");
        ws.send(JSON.stringify({ type: "join", roomId, name: nameRef.current }));
      };
      ws.onmessage = (ev) => {
        const msg: ServerMessage = JSON.parse(ev.data);
        if (msg.type === "state") {
          setRoom(msg.room);
          setYouId(msg.youId);
        }
      };
      ws.onclose = () => {
        setStatus("closed");
        if (!closedByUs) reconnectTimer = setTimeout(connect, 1000);
      };
      ws.onerror = () => ws.close();
    };

    connect();

    return () => {
      closedByUs = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [roomId]);

  return {
    status,
    room,
    youId,
    vote: (value) => send({ type: "vote", value }),
    reveal: () => send({ type: "reveal" }),
    reset: () => send({ type: "reset" }),
    rename: (n) => send({ type: "rename", name: n }),
    setTopic: (topic) => send({ type: "setTopic", topic }),
  };
}
