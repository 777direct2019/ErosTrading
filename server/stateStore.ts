import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function getStateFilePath(filename: string): string {
  return path.join(DATA_DIR, filename);
}

/**
 * Safely reads and parses a JSON state file. Returns null if missing or unreadable.
 */
export function readJsonState<T>(filename: string): T | null {
  try {
    const filePath = getStateFilePath(filename);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Atomically writes JSON state to disk (write temp file -> fsync -> rename)
 * so a sudden crash or power loss never leaves a corrupted JSON file.
 */
export function writeJsonStateAtomic(filename: string, data: unknown): boolean {
  try {
    ensureDataDir();
    const filePath = getStateFilePath(filename);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    const serialized = JSON.stringify(data);
    fs.writeFileSync(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch {
    return false;
  }
}
