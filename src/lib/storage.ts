/* Client storage hygiene (SRS S-4 shared lab computer, FR-21).
 * - No session id or token is ever stored client-side (the session is an
 *   HttpOnly cookie).
 * - The paint-fast cache (NFR-02) lives in sessionStorage (gone when the tab
 *   closes), is keyed by user id, and never holds message text.
 * - Everything prefixed wp_ is wiped on sign-out, session end and deletion. */

const PREFIX = "wp_";

function stores(): Storage[] {
  if (typeof window === "undefined") return [];
  const out: Storage[] = [];
  try {
    out.push(window.sessionStorage);
  } catch {
    /* blocked */
  }
  try {
    out.push(window.localStorage);
  } catch {
    /* blocked */
  }
  return out;
}

export function cacheGet<T>(userId: string, name: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const v = window.sessionStorage.getItem(`${PREFIX}${userId}_${name}`);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

export function cacheSet(userId: string, name: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`${PREFIX}${userId}_${name}`, JSON.stringify(value));
  } catch {
    /* quota / private mode */
  }
}

/** Remove every wp_* key from session and local storage (and legacy prototype keys). */
export function clearAllClientData() {
  const legacy = ["pixelcat_reminders"];
  for (const s of stores()) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (k && (k.startsWith(PREFIX) || legacy.includes(k))) keys.push(k);
      }
      keys.forEach((k) => s.removeItem(k));
    } catch {
      /* ignore */
    }
  }
}
