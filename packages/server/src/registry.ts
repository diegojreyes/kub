import { DEFAULT_ROOM_CONFIG, type RoomConfig } from "@rumi/shared";
import { Room, generateRoomCode } from "./room.js";
import { deleteSnapshot, loadAllSnapshots, saveSnapshot } from "./store.js";

const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes
const GC_INTERVAL_MS = 60 * 1000;

export class RoomRegistry {
  private rooms = new Map<string, Room>();

  async boot() {
    const snapshots = await loadAllSnapshots();
    for (const state of snapshots) {
      const room = Room.fromSnapshot(
        state,
        (r) => void saveSnapshot(r.state),
        (r) => this.drop(r.code),
      );
      this.rooms.set(room.code, room);
    }
    setInterval(() => this.gc(), GC_INTERVAL_MS).unref();
  }

  create(config: Partial<RoomConfig> = {}): Room {
    let code = generateRoomCode();
    while (this.rooms.has(code)) code = generateRoomCode();
    const room = new Room(
      code,
      { ...DEFAULT_ROOM_CONFIG, ...config },
      (r) => void saveSnapshot(r.state),
      (r) => this.drop(r.code),
    );
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  drop(code: string) {
    this.rooms.delete(code);
    void deleteSnapshot(code);
  }

  private gc() {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.isEmpty() && now - room.lastActivity > EMPTY_ROOM_TTL_MS) {
        this.drop(room.code);
      }
    }
  }
}
