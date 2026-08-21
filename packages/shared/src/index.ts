// Shared WebSocket protocol between the server and web client.

/** A card value. `null` means the user hasn't voted yet. */
export type CardValue = string;

/** Default Fibonacci-ish deck, matching common planning poker decks. */
export const DEFAULT_DECK: CardValue[] = [
  "0",
  "1",
  "2",
  "3",
  "5",
  "8",
  "13",
  "21",
  "34",
  "?",
  "☕",
];

export interface User {
  id: string;
  name: string;
  /** Whether this user has picked a card this round. */
  hasVoted: boolean;
  /**
   * The chosen card. Only populated (non-null) once the round is `revealed`;
   * hidden while voting so nobody can peek.
   */
  vote: CardValue | null;
}

export interface RoomState {
  id: string;
  topic: string;
  deck: CardValue[];
  revealed: boolean;
  users: User[];
}

// ---- Client -> Server messages ----

export type ClientMessage =
  | { type: "join"; roomId: string; name: string }
  | { type: "vote"; value: CardValue | null }
  | { type: "reveal" }
  | { type: "reset" }
  | { type: "rename"; name: string }
  | { type: "setTopic"; topic: string };

// ---- Server -> Client messages ----

export type ServerMessage =
  | { type: "state"; youId: string; room: RoomState }
  | { type: "error"; message: string };
