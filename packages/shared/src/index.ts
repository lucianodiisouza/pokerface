// Shared types and the WebSocket protocol between the server and web client.

/** A card value. */
export type CardValue = string;

/** Named deck presets the facilitator can switch between. */
export const DECKS = {
  fibonacci: ["0", "1", "2", "3", "5", "8", "13", "21", "34", "?", "☕"],
  tshirt: ["XS", "S", "M", "L", "XL", "XXL", "?", "☕"],
} as const satisfies Record<string, CardValue[]>;

export type DeckName = keyof typeof DECKS;

export const DEFAULT_DECK: CardValue[] = [...DECKS.fibonacci];

/** Find the preset name for a deck, if it matches one. */
export function deckName(deck: CardValue[]): DeckName | null {
  for (const [name, preset] of Object.entries(DECKS)) {
    if (preset.length === deck.length && preset.every((v, i) => v === deck[i])) {
      return name as DeckName;
    }
  }
  return null;
}

/** Allowed voting-timer durations, in seconds. */
export const TIMER_OPTIONS = [60, 30, 15, 5] as const;

export type RoundStatus = "pending" | "active" | "finished";

export interface Round {
  id: string;
  orderIndex: number;
  title: string;
  /** The task link, if this round came from a URL. */
  url: string | null;
  status: RoundStatus;
  /** Agreed estimate, set when the facilitator finishes the round. */
  estimate: CardValue | null;
}

/** A single recorded vote, shown in a finished round's history. */
export interface RecordedVote {
  name: string;
  value: CardValue;
}

export interface User {
  id: string;
  name: string;
  /** Whether this user has voted on the active round. */
  hasVoted: boolean;
  /** The chosen card; only populated once the active round is `revealed`. */
  vote: CardValue | null;
  /** True for the participant currently running the session. */
  isFacilitator: boolean;
}

export interface RoomState {
  id: string;
  name: string;
  deck: CardValue[];
  /** True when nobody owns the room; it self-destructs after `expiresAt`. */
  ephemeral: boolean;
  /** Epoch ms when an ephemeral room expires, else null. */
  expiresAt: number | null;
  /** Whether the active round's cards are face-up. */
  revealed: boolean;
  users: User[];
  rounds: Round[];
  /** Id of the active round, or null when every round is finished. */
  activeRoundId: string | null;
  /** Whether *you* (the receiving client) may run the session. */
  youAreFacilitator: boolean;
  /** Epoch ms when the running voting timer ends, or null if none. */
  timerEndsAt: number | null;
}

/** Public info about the signed-in facilitator (or null when anonymous). */
export interface AuthUser {
  id: string;
  email: string;
  /** Preferred deck applied to new rooms this user creates. */
  defaultDeck: CardValue[];
}

// ---- Client -> Server (WebSocket) messages ----

export type ClientMessage =
  | { type: "join"; roomId: string; name: string; token?: string }
  | { type: "vote"; value: CardValue | null }
  | { type: "reveal" }
  | { type: "reset" }
  | { type: "rename"; name: string }
  // Facilitator-only:
  | { type: "finishRound"; estimate: CardValue | null }
  | { type: "activateRound"; roundId: string }
  | { type: "skipRound" }
  | { type: "addRounds"; text: string }
  | { type: "setDeck"; deck: CardValue[] }
  | { type: "startTimer"; seconds: number }
  | { type: "cancelTimer" }
  | { type: "passFacilitator"; targetId: string };

// ---- Server -> Client (WebSocket) messages ----

export type ServerMessage =
  | { type: "state"; youId: string; room: RoomState }
  | { type: "notice"; message: string }
  | { type: "roundHistory"; roundId: string; votes: RecordedVote[] }
  | { type: "error"; message: string };

/** Parsed result of pasting a blob of task links / lines. */
export interface ParsedRound {
  title: string;
  url: string | null;
}
