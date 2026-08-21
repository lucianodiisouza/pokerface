import { randomUUID } from "node:crypto";
import { DEFAULT_DECK, type CardValue, type RoomState, type User } from "@pokerface/shared";

interface Member {
  id: string;
  name: string;
  vote: CardValue | null;
}

export class Room {
  readonly id: string;
  topic = "";
  deck: CardValue[] = DEFAULT_DECK;
  revealed = false;
  members = new Map<string, Member>();

  constructor(id: string) {
    this.id = id;
  }

  addMember(name: string): string {
    const id = randomUUID();
    this.members.set(id, { id, name: name.trim() || "Anonymous", vote: null });
    return id;
  }

  removeMember(id: string): void {
    this.members.delete(id);
  }

  rename(id: string, name: string): void {
    const m = this.members.get(id);
    if (m) m.name = name.trim() || "Anonymous";
  }

  vote(id: string, value: CardValue | null): void {
    const m = this.members.get(id);
    if (!m || this.revealed) return;
    // Toggle off if the same card is clicked again.
    m.vote = m.vote === value ? null : value;
  }

  reveal(): void {
    this.revealed = true;
  }

  reset(): void {
    this.revealed = false;
    for (const m of this.members.values()) m.vote = null;
  }

  setTopic(topic: string): void {
    this.topic = topic.slice(0, 200);
  }

  get isEmpty(): boolean {
    return this.members.size === 0;
  }

  /** Public view of the room. Hides individual votes until revealed. */
  toState(): RoomState {
    const users: User[] = [...this.members.values()].map((m) => ({
      id: m.id,
      name: m.name,
      hasVoted: m.vote !== null,
      vote: this.revealed ? m.vote : null,
    }));
    return {
      id: this.id,
      topic: this.topic,
      deck: this.deck,
      revealed: this.revealed,
      users,
    };
  }
}

export class RoomStore {
  private rooms = new Map<string, Room>();

  get(id: string): Room {
    let room = this.rooms.get(id);
    if (!room) {
      room = new Room(id);
      this.rooms.set(id, room);
    }
    return room;
  }

  /** Drop a room once its last member leaves, freeing memory. */
  cleanup(room: Room): void {
    if (room.isEmpty) this.rooms.delete(room.id);
  }
}
