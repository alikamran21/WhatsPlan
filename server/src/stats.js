/**
 * In-process counters for the administrator health view (FR-27). They hold no
 * user content, only numbers, and reset when the server restarts.
 */
export function createStats(clock) {
  const day = () => new Date(clock.now()).toISOString().slice(0, 10);
  const daily = () => ({ date: day(), count: 0 });
  const s = {
    startedAt: clock.now(),
    errors: { classifier: 0, email: 0, whatsapp: 0, api: 0 },
    ai: daily(),
    aiRecent: [], // timestamps of AI calls in the last minute
    companion: daily(),
    email: daily(),
  };
  const bump = (key) => {
    if (s[key].date !== day()) s[key] = daily();
    s[key].count++;
  };
  return {
    error(kind) { if (kind in s.errors) s.errors[kind]++; },
    aiCall() {
      bump("ai");
      const now = clock.now();
      s.aiRecent = s.aiRecent.filter((t) => now - t < 60_000);
      s.aiRecent.push(now);
    },
    companionCall() { bump("companion"); },
    emailSent() { bump("email"); },
    snapshot() {
      const now = clock.now();
      const today = (k) => (s[k].date === day() ? s[k].count : 0);
      return {
        uptimeSec: Math.round((now - s.startedAt) / 1000),
        errors: { ...s.errors },
        aiToday: today("ai"),
        aiLastMinute: s.aiRecent.filter((t) => now - t < 60_000).length,
        companionToday: today("companion"),
        emailToday: today("email"),
      };
    },
  };
}
