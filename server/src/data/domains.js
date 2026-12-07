import { DEFAULT_MEETING_DOMAINS } from "../config.js";

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Administrator's list of approved meeting services (FR-18). A meeting link is
 * clickable only when its host is a listed domain or a subdomain of one.
 */
export function createDomains(db) {
  const read = () => {
    const r = db.prepare("SELECT value FROM settings WHERE key = 'meeting_domains'").get();
    return r ? JSON.parse(r.value) : DEFAULT_MEETING_DOMAINS;
  };
  let cache = read();

  return {
    list: () => [...cache],
    set(domains) {
      if (!Array.isArray(domains) || domains.length > 50) throw new Error("domains must be a list of at most 50 entries");
      const clean = [...new Set(domains.map((d) => String(d).trim().toLowerCase().replace(/^\*\./, "")))];
      for (const d of clean) if (!HOST_RE.test(d)) throw new Error(`not a domain: ${d}`);
      db.prepare("INSERT INTO settings (key, value) VALUES ('meeting_domains', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(JSON.stringify(clean));
      cache = clean;
      return [...cache];
    },
    isApproved(link) {
      if (!link) return false;
      let u;
      try { u = new URL(link); } catch { return false; }
      if (u.protocol !== "https:" && u.protocol !== "http:") return false;
      if (u.username || u.password) return false; // "https://zoom.us@evil.example" tricks
      const host = u.hostname.toLowerCase().replace(/\.$/, "");
      return cache.some((d) => host === d || host.endsWith(`.${d}`));
    },
  };
}
