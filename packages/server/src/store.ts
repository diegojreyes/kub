/**
 * Persistence: one JSON snapshot file per room, written after every
 * accepted mutation. No native dependencies (no SQLite build step) —
 * rooms are small, writes are infrequent relative to a human's reaction
 * time, and a plain file is trivial to inspect while developing.
 */
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { GameState } from "@rumi/shared";

const DATA_DIR = path.resolve(process.env.RUMI_DATA_DIR ?? path.join(process.cwd(), "data"));

async function ensureDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

function fileFor(code: string): string {
  return path.join(DATA_DIR, `${code}.json`);
}

export async function saveSnapshot(state: GameState): Promise<void> {
  await ensureDir();
  await writeFile(fileFor(state.roomCode), JSON.stringify(state), "utf8");
}

export async function deleteSnapshot(code: string): Promise<void> {
  await rm(fileFor(code), { force: true });
}

export async function loadAllSnapshots(): Promise<GameState[]> {
  await ensureDir();
  const files = await readdir(DATA_DIR);
  const states: GameState[] = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const raw = await readFile(path.join(DATA_DIR, file), "utf8");
      states.push(JSON.parse(raw) as GameState);
    } catch {
      // corrupt or partial write; skip it rather than crash the boot
    }
  }
  return states;
}
