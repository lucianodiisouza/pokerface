import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CardValue,
  ClientMessage,
  RecordedVote,
  RoomState,
  ServerMessage,
} from "@pokerface/shared";
import { getToken } from "./api";

export type ConnStatus = "connecting" | "open" | "closed";

export interface UseRoom {
  status: ConnStatus;
  room: RoomState | null;
  youId: string | null;
  error: string | null;
  notice: string | null;
  /** Recorded votes for finished rounds, filled in as they finish. */
  history: Record<string, RecordedVote[]>;
  vote: (value: CardValue | null) => void;
  reveal: () => void;
  reset: () => void;
  rename: (name: string) => void;
  finishRound: (estimate: CardValue | null) => void;
  activateRound: (roundId: string) => void;
  skipRound: () => void;
  addRounds: (text: string) => void;
  setDeck: (deck: CardValue[]) => void;
  startTimer: (seconds: number) => void;
  cancelTimer: () => void;
  passFacilitator: (targetId: string) => void;
}

function wsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) return configured;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}

export function useRoom(
  roomId: string,
  name: string,
  seedHistory: Record<string, RecordedVote[]> = {}
): UseRoom {
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [youId, setYouId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, RecordedVote[]>>(seedHistory);

  const wsRef = useRef<WebSocket | null>(null);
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
        ws.send(
          JSON.stringify({ type: "join", roomId, name: nameRef.current, token: getToken() ?? undefined })
        );
      };
      ws.onmessage = (ev) => {
        const msg: ServerMessage = JSON.parse(ev.data);
        if (msg.type === "state") {
          setRoom(msg.room);
          setYouId(msg.youId);
        } else if (msg.type === "notice") {
          setNotice(msg.message);
        } else if (msg.type === "roundHistory") {
          setHistory((h) => ({ ...h, [msg.roundId]: msg.votes }));
        } else if (msg.type === "error") {
          setError(msg.message);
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
    error,
    notice,
    history,
    vote: (value) => send({ type: "vote", value }),
    reveal: () => send({ type: "reveal" }),
    reset: () => send({ type: "reset" }),
    rename: (n) => send({ type: "rename", name: n }),
    finishRound: (estimate) => send({ type: "finishRound", estimate }),
    activateRound: (roundId) => send({ type: "activateRound", roundId }),
    skipRound: () => send({ type: "skipRound" }),
    addRounds: (text) => send({ type: "addRounds", text }),
    setDeck: (deck) => send({ type: "setDeck", deck }),
    startTimer: (seconds) => send({ type: "startTimer", seconds }),
    cancelTimer: () => send({ type: "cancelTimer" }),
    passFacilitator: (targetId) => send({ type: "passFacilitator", targetId }),
  };
}
