/** Per-room house rules, threaded through the engine from day one. */
export type RoomConfig = {
  initialMeldThreshold: number;
  tilesDealt: number;
  jokerPenalty: number;
  turnTimerSeconds: number | null; // null = untimed
  showDraftPreviews: boolean;
};

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  initialMeldThreshold: 30,
  tilesDealt: 14,
  jokerPenalty: 30,
  turnTimerSeconds: null,
  showDraftPreviews: true,
};
