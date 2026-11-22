/**
 * localStorage access that never throws: private windows, blocked site data
 * and full quotas all degrade to "nothing stored" instead of breaking the game.
 */
const PREFIX = "make-your-country:";

export const StorageKeys = {
  save: `${PREFIX}save`,
  muted: `${PREFIX}muted`,
  coached: `${PREFIX}coached`,
} as const;

export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable or full: the game keeps working without persistence.
  }
}

export function removeStored(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // See writeStored.
  }
}
