/**
 * Injectable clock. Production uses Date.now(); tests pin or advance time so
 * fit criteria like "24 hours and 1 minute of inactivity" run instantly.
 */
let fixed = null;
let offset = 0;

export const clock = {
  now: () => (fixed !== null ? fixed : Date.now() + offset),
  set(ms) { fixed = ms; },
  advance(ms) { if (fixed !== null) fixed += ms; else offset += ms; },
  reset() { fixed = null; offset = 0; },
};
